import { useSyncExternalStore } from "react";
import { WifiOff } from "lucide-react";
import "../../styles/error-states.css";

function subscribe(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => { window.removeEventListener("online", callback); window.removeEventListener("offline", callback); };
}
const snapshot = () => navigator.onLine;
export function ConnectionStatus() {
  const online = useSyncExternalStore(subscribe, snapshot, () => true);
  if (online) return null;
  return <div className="onde-connection-status" role="status"><WifiOff aria-hidden="true" /><span><strong>You're offline.</strong> You can still browse available local information.</span></div>;
}
