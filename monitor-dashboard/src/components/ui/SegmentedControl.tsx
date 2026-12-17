import { cx } from '../../lib/cx';

interface SegmentedControlProps<T extends string> {
    options: readonly T[];
    value: T;
    onChange: (value: T) => void;
    /** Names the group for assistive tech. */
    label: string;
    size?: 'md' | 'sm';
    /** Stretch to the container, each option an equal share. */
    fill?: boolean;
    disabled?: boolean;
    renderLabel?: (option: T) => string;
}

export function SegmentedControl<T extends string>({
    options,
    value,
    onChange,
    label,
    size = 'md',
    fill = false,
    disabled,
    renderLabel,
}: SegmentedControlProps<T>) {
    return (
        <div role="group" aria-label={label} className={cx('am-seg', size === 'sm' && 'am-seg--sm', fill && 'am-seg--fill')}>
            {options.map(option => (
                <button
                    key={option}
                    type="button"
                    aria-pressed={value === option}
                    disabled={disabled}
                    onClick={() => onChange(option)}
                    className="am-seg__opt label"
                >
                    {renderLabel ? renderLabel(option) : option}
                </button>
            ))}
        </div>
    );
}
