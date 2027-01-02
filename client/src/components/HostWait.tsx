import { Loader } from 'lucide-react';

export default function HostWait(props: { action: string } | { message: string }) {
  return (
    <div role="status" className="host-wait">
      <Loader aria-hidden="true" />
      {'message' in props ? <span>{props.message}</span> : <span>Esperando<span className="wait-detail"> a que el host {props.action}</span><span className="wait-short"> al host</span>…</span>}
    </div>
  );
}
