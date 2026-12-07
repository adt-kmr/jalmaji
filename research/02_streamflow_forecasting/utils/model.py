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


