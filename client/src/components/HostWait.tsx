import { Loader } from 'lucide-react';

export default function HostWait({ action }: { action: string }) {
  return (
    <div role="status" className="host-wait">
      <Loader aria-hidden="true" />
      <span>Esperando<span className="wait-detail"> a que el host {action}</span><span className="wait-short"> al host</span>…</span>
    </div>
  );
}
