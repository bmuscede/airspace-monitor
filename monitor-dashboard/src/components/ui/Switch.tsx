interface SwitchProps {
    checked: boolean;
    onChange: (checked: boolean) => void;
    /** Names the switch for assistive tech. */
    label: string;
    disabled?: boolean;
    title?: string;
    /** Draw "On"/"Off" beside the track. */
    showState?: boolean;
}

export function Switch({ checked, onChange, label, disabled, title, showState = true }: SwitchProps) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            title={title}
            disabled={disabled}
            onClick={() => onChange(!checked)}
            className="am-switch"
        >
            <span className="am-switch__track">
                <span className="am-switch__thumb" />
            </span>
            {showState && (
                <span className="am-switch__state label" aria-hidden="true">
                    {checked ? 'On' : 'Off'}
                </span>
            )}
        </button>
    );
}
