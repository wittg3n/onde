import { Check, Monitor, Moon, Settings, Sun } from "lucide-react";
import { AnimatedPopover, AnimatedPopoverItem } from "../ui/AnimatedPopover";
import { ErrorState } from "../ui/ErrorState";
import { useTheme } from "../../providers/theme";

const themes = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

export function SettingsPopover({ open, onOpenChange }: Props) {
  return (
    <AnimatedPopover
      open={open}
      onOpenChange={onOpenChange}
      label="Settings"
      className="settings-popover"
      trigger={
        <button
          type="button"
          className="button button-ghost header-popover-trigger header-settings"
          title="Settings"
          aria-label="Settings"
        >
          <Settings aria-hidden="true" />
        </button>
      }
    >
      <SettingsContent />
    </AnimatedPopover>
  );
}

function SettingsContent() {
  const { theme, select, saveFailed, retrySave } = useTheme();
  return (
    <>
      <div className="header-popover-heading">
        <h2>Settings</h2>
      </div>
      <div className="header-popover-scroll settings-content">
        <AnimatedPopoverItem index={0}>
          <fieldset className="settings-theme-group">
            <legend>Appearance</legend>
            {themes.map(({ value, label, icon: Icon }) => (
              <label
                className="settings-theme-option"
                key={value}
                data-selected={theme === value}
              >
                <input
                  type="radio"
                  name="onde-appearance"
                  value={value}
                  checked={theme === value}
                  onChange={() => select(value)}
                />
                <Icon aria-hidden="true" />
                <span>{label}</span>
                {theme === value && (
                  <Check className="settings-check" aria-hidden="true" />
                )}
              </label>
            ))}
          </fieldset>
        </AnimatedPopoverItem>
        {saveFailed && (
          <ErrorState
            variant="compact"
            severity="warning"
            title="Appearance couldn’t be saved"
            description="Your selected theme is active for this session. Try saving it again."
            retry={retrySave}
          />
        )}
      </div>
    </>
  );
}
