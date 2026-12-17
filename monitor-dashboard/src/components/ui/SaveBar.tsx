import { Save } from 'lucide-react';
import { Button } from './Button';
import { Tag } from './Status';

interface SaveBarProps {
    changeCount: number;
    canSave: boolean;
    saving?: boolean;
    /** Why saving is not possible, as the button's title. */
    blockedReason?: string;
    onSave: () => void;
    onDiscard: () => void;
}

/** Always in the same place: the right of a settings page's header. */
export function SaveBar({ changeCount, canSave, saving = false, blockedReason, onSave, onDiscard }: SaveBarProps) {
    return (
        <div className="am-savebar">
            {changeCount > 0 && (
                <Tag tone="caution" shape="caution">
                    {changeCount} Unsaved {changeCount === 1 ? 'Change' : 'Changes'}
                </Tag>
            )}
            <Button
                variant="ghost"
                onClick={onDiscard}
                disabled={changeCount === 0 || saving}
                title={changeCount === 0 ? 'Nothing to discard.' : 'Put every field back to the saved value.'}
            >
                Discard
            </Button>
            <Button
                variant="primary"
                icon={Save}
                onClick={onSave}
                disabled={!canSave || saving || changeCount === 0}
                title={blockedReason}
            >
                {saving ? 'Saving…' : 'Save Changes'}
            </Button>
        </div>
    );
}
