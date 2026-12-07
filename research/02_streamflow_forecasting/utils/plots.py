import pandas as pd
import matplotlib.pyplot as plt
from matplotlib.dates import MonthLocator, DateFormatter
import itertools
from cartopy import crs as ccrs
from cartopy import feature as cfeature


def plot_water_flows(
        train: pd.DataFrame,
        test_spatio: pd.DataFrame = None,
        test_spatio_tempo: pd.DataFrame = None,
        max_stations: int = 50,
        display: bool = True,
        save: bool = False
        ) -> None:
    """
    Plots the water flow for training and testing datasets for each station.

    Parameters:
        train (pd.DataFrame): Training dataset with water flow data.
        test_spatio (pd.DataFrame, optional): Testing dataset
            with water flow data. If not provided,
            only the training data will be plotted.
        test_spatio_tempo (pd.DataFrame, optional): Testing dataset
            with water flow data. If not provided,
            only the training data will be plotted.
        max_stations (int): Maximum number of stations to plot (default: 50).
        display (bool): Whether to display the plot (default: True).
        save (bool): Whether to save the plot as a PNG file (default: False).

    Returns:
        None. Displays or saves the generated plot.
    """
    # Prepare training data and, if available, testing data
    train = train.reset_index().rename(
        columns={"water_flow_week1": "water_flow_train"})
    if test_spatio is not None:
        test_spatio = test_spatio.reset_index().rename(
            columns={"water_flow_week1": "water_flow_ts"})
    if test_spatio_tempo is not None:
        test_spatio_tempo = test_spatio_tempo.reset_index().rename(
            columns={"water_flow_week1": "water_flow_tst"})

    data = pd.concat([train,
                      test_spatio,
                      test_spatio_tempo], ignore_index=False)
    data['ObsDate'] = pd.to_datetime(data['ObsDate'])

    # Group data by station code and only process the first max_stations groups
    station_groups = itertools.islice(data.groupby('station_code', sort=False),
                                      max_stations)
    groups_list = list(station_groups)
    nb_fig = len(groups_list)

    # Create subplots for each station
    fig, axes = plt.subplots(nb_fig, 1, figsize=(20, 5 * nb_fig), sharex=True)
    if nb_fig == 1:
        axes = [axes]

    for ax, (station_code, station_data) in zip(axes, groups_list):
        # Plot training data
        ax.plot(station_data['ObsDate'], station_data['water_flow_train'],
                label='Training', color='blue')
        # Plot testing data if available
        if test_spatio is not None:
            ax.plot(station_data['ObsDate'], station_data['water_flow_ts'],
                    label='Temporal Split', color='orange')
        if test_spatio_tempo is not None:
            ax.plot(station_data['ObsDate'], station_data['water_flow_tst'],
                    label='Spatio-temporal Split', color='red')
        ax.set_title(f'Water Flow for Station: {station_code}')
        ax.set_xlabel('Observation Date')
        ax.set_ylabel('Average weekly water Flow (m³/s)')
        ax.legend()
        ax.grid(True)

        # Set x-axis ticks to display every 3 months and format the dates
        ax.xaxis.set_major_locator(MonthLocator(interval=3))
        ax.xaxis.set_major_formatter(DateFormatter('%b %Y'))

    plt.xticks(rotation=45)
    plt.tight_layout()

    if save:
        current_date = pd.Timestamp.now().strftime('%d-%m-%Y_%H-%M')
        save_path = f'../../figures/data/{current_date}_wf_stations.png'
        fig.savefig(save_path)
        print(f"Plot saved to {save_path}")

    if display:
        plt.show()
    else:
        plt.close(fig)


