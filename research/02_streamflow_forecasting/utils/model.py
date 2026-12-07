import os
import re
import random
from math import sqrt
from datetime import datetime
from typing import List, Tuple

import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
from tabulate import tabulate
import joblib
from sklearn.metrics import mean_squared_error, mean_absolute_error

from .helpers import save_or_create
from tensorflow.keras.models import Sequential
from tensorflow.keras.layers import Dense, Dropout, Input
from tensorflow.keras.optimizers import Adam


def standardize_values(y: np.ndarray,
                       stations: np.ndarray,
                       station_stats: pd.DataFrame) -> np.ndarray:
    """
    Standardize values based on station-level statistics.

    Parameters:
        y (np.ndarray): The values to standardize.
        stations (np.ndarray): The station codes.
        station_stats (pd.DataFrame): The station-level statistics.

    Returns:
        np.ndarray: The standardized values.
    """
    out = np.empty_like(y, dtype=float)
    for s in np.unique(stations):
        idx = stations == s
        min = station_stats.loc[s, 'min']
        max = station_stats.loc[s, 'max']
        out[idx] = (y[idx] - min) * 100.0 / (max - min)
    return out


def split_dataset(
    ds: pd.DataFrame,
    p: float = 0.75,
    time: str = None,
    seed: int = 42,
    test_stations: np.ndarray = None
):
    """
    Splits the dataset into training and testing sets
    based on the specified method.

    Parameters:
        ds (pd.DataFrame): The dataset containing data.
        p (float): The proportion of stations
        for the training set.
        time (str, optional): The timestamp for temporal split.
        seed (int): Random seed for reproducibility (default is 42).
        test_stations (np.ndarray): The list of test stations
        (for the Spatio-Temporal split).

    Returns:
        tuple: X_train, y_train, X_test, y_test, train_stations, test_stations
    """
    station_code = ds['station_code'].unique()
    random.seed(seed)
    random.shuffle(station_code)

    if test_stations is not None:
        train_stations = [s for s in station_code if s not in test_stations]
    else:
        test_stations = station_code[int(len(station_code) * p):]
        train_stations = station_code[:int(len(station_code) * p)]

    test_temporal = ds[pd.to_datetime(ds.index) >= pd.to_datetime(time)]
    test_temporal = test_temporal[
        test_temporal['station_code'].isin(train_stations)
    ]

    train = ds[ds['station_code'].isin(train_stations)]
    test_spatio_temporal = ds[ds['station_code'].isin(test_stations)]
    train = train[pd.to_datetime(train.index) < pd.to_datetime(time)]
    test_spatio_temporal = test_spatio_temporal[
        pd.to_datetime(test_spatio_temporal.index) >= pd.to_datetime(time)
    ]
    return train, test_spatio_temporal, test_temporal


def get_station_stats(
    y: np.ndarray,
    station_code: np.ndarray
) -> pd.DataFrame:
    """
    Compute station-level statistics for the given data.

    Args:
        y (np.ndarray): A NumPy array of numeric measurements or target values.
        station_code (np.ndarray): A NumPy array of station codes.

    Returns:
        pd.DataFrame: A DataFrame where each row corresponds
            to a unique station code and includes statistics.
    """
    df = pd.DataFrame({'y': y, 'station_code': station_code})
    station_stats = df.groupby('station_code')['y'].agg(
        ['mean', 'std', 'min', 'max'])
    return station_stats


def standardize_prediction_intervals(
    y_pred_intervals: np.ndarray,
    stations: np.ndarray,
    station_stats: pd.DataFrame
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Standardizes the prediction interval values for a set of
    stations using the provided station statistics.

    Args:
        y_pred_intervals (np.ndarray): the predicted interval values.
        stations (np.ndarray): station codes.
        station_stats (pd.DataFrame): statistics for each station.

    Returns:
        Tuple[np.ndarray, np.ndarray]: standardized lower and
            upper prediction interval values.
    """
    if y_pred_intervals is None:
        return None, None

    if len(y_pred_intervals.shape) == 3:
        y_pred_lower_std = standardize_values(
            y_pred_intervals[:, 0, 0],
            stations,
            station_stats)
        y_pred_upper_std = standardize_values(
            y_pred_intervals[:, 1, 0],
            stations,
            station_stats)
    else:
        y_pred_lower_std = standardize_values(
            y_pred_intervals[:, 0],
            stations,
            station_stats)
        y_pred_upper_std = standardize_values(
            y_pred_intervals[:, 1],
            stations,
            station_stats)

    return y_pred_lower_std, y_pred_upper_std


def compute_per_station_metrics(
    y_true_std: np.ndarray,
    y_pred_std: np.ndarray,
    stations: np.ndarray,
    y_pred_lower_std: np.ndarray = None,
    y_pred_upper_std: np.ndarray = None
) -> pd.DataFrame:
    """
    Compute station-level performance metrics including scaled RMSE,
    scaled MAE, coverage, scaled prediction interval size,
    and Gaussian negative log-likelihood.

    Parameters:
        y_true_std (np.ndarray): Standardized ground truth.
        y_pred_std (np.ndarray): Array of predicted standardized predictions.
        stations (np.ndarray): Station codes.
        y_pred_lower_std (np.ndarray): lower prediction interval values.
        y_pred_upper_std (np.ndarray): upper prediction interval values.

    Returns:
    pd.DataFrame
        Dataframe with the following metrics:
            - station_code: Identifier for the station.
            - scaled_rmse: Scaled Root Mean Squared Error for the station.
            - scaled_mae: Scaled Mean Absolute Error for the station.
            - coverage
            - scaled_interval_size: Average size of the prediction interval
            - log_likelihood: Gaussian negative log-likelihood.
    """
    station_list = np.unique(stations)

    records = []

    has_intervals = (
        (y_pred_lower_std is not None) and
        (y_pred_upper_std is not None)
    )

    for s in station_list:
        idx = (stations == s)
        y_true_s = y_true_std[idx]
        y_pred_s = y_pred_std[idx]

        rmse_s = sqrt(mean_squared_error(y_true_s, y_pred_s))
        mae_s = mean_absolute_error(y_true_s, y_pred_s)

        if has_intervals:
            y_lower_s = y_pred_lower_std[idx]
            y_upper_s = y_pred_upper_std[idx]

            # Estimate sigma using the 95% confidence interval approximation
            sigma_s = (y_upper_s - y_lower_s) / 3.29

            # Compute Gaussian negative log-likelihood
            nll_s = (1 / len(y_true_s)) * np.sum(
               np.log(sigma_s) + abs((y_true_s - y_pred_s)) / abs(2 * sigma_s)
            )

            coverage_s = np.mean(
                (y_true_s >= y_lower_s) & (y_true_s <= y_upper_s))
            interval_size_s = np.mean(y_upper_s - y_lower_s)
        else:
            sigma_s = np.std(y_true_s - y_pred_s)  # Fallback estimation
            sigma_s = max(sigma_s, 1e-6)  # Ensure non-zero, positive sigma

            nll_s = (1 / len(y_true_s)) * np.sum(
                np.log(sigma_s) + abs((y_true_s - y_pred_s)) / abs(2 * sigma_s)
            )

            coverage_s = np.nan
            interval_size_s = np.nan

        # Collect station-level metrics
        records.append({
            'station_code': s,
            'scaled_rmse': rmse_s,
            'scaled_mae': mae_s,
            'coverage': coverage_s,
            'scaled_interval_size': interval_size_s,
            'log_likelihood': nll_s
        })

    return pd.DataFrame(records)


def summarize_metrics(
    metrics: pd.DataFrame,
    model_name: str,
    dataset_type: str
) -> pd.DataFrame:
    """
    Given a station-level metrics DataFrame, compute average (per station)
    values and a final score.

    Parameters:
        metrics (pd.DataFrame): station-level metrics.
        model_name (str): The name of the model.
        dataset_type (str): The type of dataset used (e.g., "test").

    Returns:
    pd.DataFrame
        A DataFrame containing the final model-level metrics
        (scaled RMSE, log-likelihood, scaled MAE, coverage,
        scaled interval size).
    """
    rmse_final = np.nanmean(metrics['scaled_rmse'])
    mae_final = np.nanmean(metrics['scaled_mae'])
    log_likelihood = np.nanmean(metrics['log_likelihood'])

    if metrics['coverage'].count() == 0:
        coverage_final = np.nan
        interval_size_final = np.nan
    else:
        coverage_final = np.nanmean(metrics['coverage'])
        interval_size_final = np.nanmean(metrics['scaled_interval_size'])

    data = {
        "model": [model_name],
        "dataset": [dataset_type],
        "scaled_rmse": [rmse_final],
        "log_likelihood": [log_likelihood],
        "scaled_mae": [mae_final],
        "coverage": [coverage_final],
        "scaled_interval_size": [interval_size_final],
    }
    return pd.DataFrame(data)


