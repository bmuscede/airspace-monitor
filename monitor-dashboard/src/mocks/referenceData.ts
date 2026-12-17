import type { ReferenceData } from '../api/types';

/**
 * Dummy reference data: just enough names to draw the sample flights and
 * history. The real lookup belongs to the service, which already holds the
 * airline names and marks (data/aircraft_colours.csv, data/logos/) and the
 * aircraft database.
 *
 * Logo URLs point at the endpoint the service is expected to grow; until then
 * the dev server answers them from data/logos (see vite/mockApi.ts).
 */

const airline = (name: string, code: string) => ({ name, logo_url: `/api/airlines/${code}/logo` });

export const SAMPLE_REFERENCE: ReferenceData = {
    airlines: {
        ACA: airline('Air Canada', 'ACA'),
        JZA: airline('Jazz', 'JZA'),
        POE: airline('Porter Airlines', 'POE'),
        WJA: airline('WestJet', 'WJA'),
        TSC: airline('Air Transat', 'TSC'),
        RPA: airline('Republic Airways', 'RPA'),
        DAL: airline('Delta Air Lines', 'DAL'),
        UAL: airline('United Airlines', 'UAL'),
        JBU: airline('JetBlue', 'JBU'),
        FDX: airline('FedEx Express', 'FDX'),
        BAW: airline('British Airways', 'BAW'),
        AFR: airline('Air France', 'AFR'),
        KLM: airline('KLM', 'KLM'),
        DLH: airline('Lufthansa', 'DLH'),
        UAE: airline('Emirates', 'UAE'),
    },
    airports: {
        YOW: { city: 'Ottawa', name: 'Macdonald-Cartier Intl' },
        YYZ: { city: 'Toronto', name: 'Pearson Intl' },
        YUL: { city: 'Montréal', name: 'Trudeau Intl' },
        YHZ: { city: 'Halifax', name: 'Stanfield Intl' },
        YQB: { city: 'Québec City', name: 'Jean Lesage Intl' },
        YWG: { city: 'Winnipeg', name: 'Richardson Intl' },
        YTZ: { city: 'Toronto', name: 'Billy Bishop' },
        YVR: { city: 'Vancouver', name: 'Vancouver Intl' },
        YYC: { city: 'Calgary', name: 'Calgary Intl' },
        YEG: { city: 'Edmonton', name: 'Edmonton Intl' },
        YYT: { city: 'St. John’s', name: 'St. John’s Intl' },
        FRA: { city: 'Frankfurt', name: 'Frankfurt am Main' },
        LHR: { city: 'London', name: 'Heathrow' },
        CDG: { city: 'Paris', name: 'Charles de Gaulle' },
        LIS: { city: 'Lisbon', name: 'Humberto Delgado' },
        AMS: { city: 'Amsterdam', name: 'Schiphol' },
        DXB: { city: 'Dubai', name: 'Dubai Intl' },
        EWR: { city: 'Newark', name: 'Newark Liberty' },
        ORD: { city: 'Chicago', name: 'O’Hare Intl' },
        IAD: { city: 'Washington', name: 'Dulles Intl' },
        LGA: { city: 'New York', name: 'LaGuardia' },
        JFK: { city: 'New York', name: 'Kennedy Intl' },
        DTW: { city: 'Detroit', name: 'Metro Wayne County' },
        MSP: { city: 'Minneapolis', name: 'St. Paul Intl' },
        ATL: { city: 'Atlanta', name: 'Hartsfield-Jackson Intl' },
        DEN: { city: 'Denver', name: 'Denver Intl' },
        BOS: { city: 'Boston', name: 'Logan Intl' },
        FLL: { city: 'Fort Lauderdale', name: 'Hollywood Intl' },
        MEM: { city: 'Memphis', name: 'Memphis Intl' },
        IND: { city: 'Indianapolis', name: 'Indianapolis Intl' },
        CUN: { city: 'Cancún', name: 'Cancún Intl' },
        PUJ: { city: 'Punta Cana', name: 'Punta Cana Intl' },
        MBJ: { city: 'Montego Bay', name: 'Sangster Intl' },
    },
    aircraft_types: {
        A320: 'Airbus A320',
        A321: 'Airbus A321',
        A21N: 'Airbus A321neo',
        A332: 'Airbus A330-200',
        A346: 'Airbus A340-600',
        A359: 'Airbus A350-900',
        A388: 'Airbus A380',
        BCS3: 'Airbus A220-300',
        B712: 'Boeing 717',
        B738: 'Boeing 737-800',
        B38M: 'Boeing 737 MAX 8',
        B39M: 'Boeing 737 MAX 9',
        B752: 'Boeing 757-200F',
        B763: 'Boeing 767-300F',
        B772: 'Boeing 777-200',
        B789: 'Boeing 787-9',
        CRJ9: 'CRJ900',
        DH8D: 'Dash 8-400',
        E295: 'Embraer E195-E2',
        E75L: 'Embraer E175',
        C172: 'Cessna 172',
        C208: 'Cessna Caravan',
        PA28: 'Piper Cherokee',
        DA40: 'Diamond DA40',
        PC12: 'Pilatus PC-12',
        BE58: 'Beechcraft Baron',
    },
};
