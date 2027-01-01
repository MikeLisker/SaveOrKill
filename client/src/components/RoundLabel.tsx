import type { Round } from '../types';

interface Props {
  round: Round;
  total: number;
  period?: string;
  preview?: boolean;
  results?: boolean;
  tied?: boolean;
}

export default function RoundLabel({round,total,period,preview,results,tied}:Props) {
  return (
    <h2 className={preview ? 'round-label clip-round clip-stat' : 'round-label'}>
      <span>{results && 'Resultados '}Ronda <strong>{round.roundNumber}<small> / {total}</small></strong></span>
      {(period || tied) && <em>{[period, tied && 'Empate'].filter(Boolean).join(' · ')}</em>}
    </h2>
  );
}
