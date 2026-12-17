import { useEffect, useState } from 'react';
import { fetchFlights, fetchServiceState } from '../api/live';
import { fetchLogs } from '../api/logs';
import { isAbortError } from '../api/client';
import type { Flight, LogEntry, ReceiverStatus, ServiceStatus } from '../types';

// TODO: See about not hardcoding these intervals.
const FLIGHT_POLL_MS = 2000;
const LOG_POLL_MS = 3000;

export interface LiveData {
    flights: Flight[];
    logs: LogEntry[];
    service: ServiceStatus;
    receiver: ReceiverStatus;
    displayMode: string;
    /** For the actions that know better than the last poll: a restart, a shutdown. */
    setService: (status: ServiceStatus) => void;
    /** The mode the service said it switched to, ahead of the next poll. */
    setDisplayMode: (mode: string) => void;
}

/**
 * Polls the service for what changes on its own: the aircraft in range, the
 * service and receiver state, and the live log.
 *
 * Polling failures stay in the console: the sidebar's status is the signal for
 * a service that has gone quiet, and a dialog every two seconds would bury the
 * page. A malformed payload keeps the last good value.
 */
export function useLiveData(): LiveData {
    const [flights, setFlights] = useState<Flight[]>([]);
    const [logs, setLogs] = useState<LogEntry[]>([]);
    const [service, setService] = useState<ServiceStatus>('checking');
    const [receiver, setReceiver] = useState<ReceiverStatus>('checking');
    const [displayMode, setDisplayMode] = useState('E-Ink');

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;

        const pollFlights = async () => {
            try {
                // TODO: For now, a jump is acceptable. We can smoothly interpolate positions over time based on the heading eventually.
                const data = await fetchFlights(signal);
                if (data) setFlights(data);
                else console.warn('Ignoring malformed /api/flights payload; keeping last known targets.');
            } catch (err) {
                if (!isAbortError(err)) console.error(err);
            }
        };

        const pollState = async () => {
            try {
                const data = await fetchServiceState(signal);
                if (!data) {
                    console.warn('Ignoring malformed /api/state payload; keeping last known status.');
                    return;
                }
                setDisplayMode(data.displayMode);
                setReceiver(data.readsbConnected ? 'connected' : 'disconnected');
                // A restart the dashboard asked for stays "restarting" until the service answers as online.
                setService(previous => (data.systemRunning ? 'online' : previous === 'restarting' ? previous : 'offline'));
            } catch (err) {
                if (isAbortError(err)) return;
                console.error(err);
                // A service that cannot be reached is offline as far as anyone
                // looking at this screen is concerned, unless it was asked to restart.
                setService(previous => (previous === 'restarting' ? previous : 'offline'));
                setReceiver('unknown');
            }
        };

        const pollLogs = async () => {
            try {
                const data = await fetchLogs(signal);
                if (data) setLogs(data);
                else console.warn('Ignoring malformed /api/logs payload; keeping last known entries.');
            } catch (err) {
                if (!isAbortError(err)) console.error(err);
            }
        };

        void pollFlights();
        void pollState();
        void pollLogs();
        const flightTimer = setInterval(() => {
            void pollFlights();
            void pollState();
        }, FLIGHT_POLL_MS);
        const logTimer = setInterval(() => void pollLogs(), LOG_POLL_MS);

        return () => {
            clearInterval(flightTimer);
            clearInterval(logTimer);
            controller.abort();
        };
    }, []);

    return { flights, logs, service, receiver, displayMode, setService, setDisplayMode };
}
