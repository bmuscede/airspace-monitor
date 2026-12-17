/** Each settings page's header, shared with ConfigGate so the page does not jump when the form arrives. */
export const SETTINGS_PAGES = {
    overview: {
        breadcrumb: ['Monitor'],
        title: 'Settings',
        description: 'What the appliance is set to right now, as the service reports it. Each card opens its page.',
    },
    backend: {
        breadcrumb: ['Settings', 'Backend'],
        title: 'Backend',
        description: 'Where the receiver thinks it is, which services it calls, and how much it keeps.',
    },
    splitflap: {
        breadcrumb: ['Settings', 'Split-Flap'],
        title: 'Split-Flap Display',
        description: 'Modules, layout, character sets — and when the flaps are allowed to move.',
    },
    network: {
        breadcrumb: ['Settings', 'Network'],
        title: 'Network',
        description: 'How the appliance gets online, and how you reach it. Changes here apply immediately — there is nothing to save.',
    },
    system: {
        breadcrumb: ['Settings', 'System'],
        title: 'System',
        description:
            'Build, data files, and the actions that take the service away for a moment. Every action here runs immediately — nothing on this page is saved.',
    },
} as const;
