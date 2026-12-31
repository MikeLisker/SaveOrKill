interface WaitingForRoundProps {
  year?: string;
  roundNumber: number;
  totalRounds: number;
}

export default function WaitingForRound({year,roundNumber,totalRounds}:WaitingForRoundProps) {
  const last=roundNumber>=totalRounds;
  return (
    <section className="screen-container round-wait" role="status">
      <span>{last?'Última ronda':'Partida en curso'}</span>
      <h1>{year ? 'Año '+year : 'Ronda '+roundNumber+'/'+totalRounds}</h1>
      <div className="wait-trail" aria-hidden="true" />
      <p>{last ? 'Verás los resultados al terminar esta ronda.' : 'Entrarás automáticamente en la siguiente ronda.'}</p>
    </section>
  );
}
