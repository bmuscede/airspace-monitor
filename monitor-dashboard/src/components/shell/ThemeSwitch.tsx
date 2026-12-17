import { MoonStar, Sun } from 'lucide-react';
import type { Theme } from '../../lib/preferences';

interface ThemeSwitchProps {
    theme: Theme;
    onChange: (theme: Theme) => void;
}

/**
 * A moon on the thumb in dark, a sun in light; the free end of the track shows
 * faintly what it switches to. On the rail it is smaller and loses its label.
 */
export function ThemeSwitch({ theme, onChange }: ThemeSwitchProps) {
    const dark = theme === 'dark';
    return (
        <div className="ax-theme">
            <span className="ax-theme__label helper">Dark Mode</span>
            <button
                type="button"
                className="ax-theme__switch"
                role="switch"
                aria-checked={dark}
                aria-label="Dark mode"
                title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
                onClick={() => onChange(dark ? 'light' : 'dark')}
            >
                <span className="ax-theme__track">
                    <span className="ax-theme__ghost ax-theme__ghost--sun">
                        <Sun strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <span className="ax-theme__ghost ax-theme__ghost--moon">
                        <MoonStar strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <span className="ax-theme__thumb">
                        <span className="ax-theme__icon ax-theme__icon--sun">
                            <Sun strokeWidth={1.75} aria-hidden="true" />
                        </span>
                        <span className="ax-theme__icon ax-theme__icon--moon">
                            <MoonStar strokeWidth={1.75} aria-hidden="true" />
                        </span>
                    </span>
                </span>
            </button>
        </div>
    );
}
