import type { Round } from '../types';

interface Props {
  round: Round;
  total: number;
  period?: string;
  preview?: boolean;
  tied?: boolean;
}

export default function RoundLabel({round,total,period,preview,tied}:Props) {
  return (
    <h2 className={preview ? 'round-label clip-round clip-stat' : 'round-label'}>
      <span>Ronda <strong>{round.roundNumber}<small> / {total}</small></strong></span>
      {(period || tied) && <em>{[period, tied && 'Empate'].filter(Boolean).join(' · ')}</em>}
    </h2>
  );
}
