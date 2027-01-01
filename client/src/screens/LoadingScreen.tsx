import { useState, useEffect } from 'react';


import type {GameMode} from '../types';
interface LoadingScreenProps {
  mode?: GameMode;
  progress?: { loaded: number; total: number } | null;
}

export default function LoadingScreen({ progress, mode }: LoadingScreenProps) {
  const accent = mode === 'eliminate' ? 'var(--color-eliminate)' : 'var(--color-save)';
  const [fakeProgress, setFakeProgress] = useState(0);
  const realProgressReceived = !!progress && progress.loaded > 0;

  useEffect(() => {
    // Usar fake progress si no tenemos progreso real detallado
    if (realProgressReceived) return;

    const interval = setInterval(() => {
      setFakeProgress(prev => {
        if (prev < 10) return prev + Math.random() * 5;
        return prev;
      });
    }, 200);

    return () => clearInterval(interval);
  }, [realProgressReceived]);

  const percentage = realProgressReceived && progress
    ? Math.min(Math.round(15 + (progress.loaded / progress.total) * 85), 100)
    : Math.min(Math.round(fakeProgress), 100);

  return (
    <div className="screen-container">
      <div className="card loading-card" style={{ alignItems: 'center', textAlign: 'center' }}>
        <div className="loading-orbit" style={{color:accent}} aria-hidden="true">
          <img src="/Logo/Logo-2.svg" alt="" />
          {Array.from({length:10},(_,i)=>(
            <i key={i} style={{transform:'rotate('+i*36+'deg)',animationDelay:(i-10)*42+'ms'}} />
          ))}
        </div>

        <h2 style={{ marginBottom: '1rem' }}>PREPARANDO PARTIDA</h2>
        
        <div style={{ width: '100%', maxWidth: '300px', marginBottom: '1.5rem' }}>
          <div style={{ 
            height: '8px', 
            background: 'rgba(255,255,255,0.1)', 
            borderRadius: '4px', 
            overflow: 'hidden',
            position: 'relative'
          }}>
            <div style={{ 
              width: `${percentage}%`, 
              height: '100%', 
              background: accent,
              borderRadius: '4px',
              transition: 'width 0.3s ease-out',
              boxShadow: '0 0 10px '+accent
            }}></div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: '0.5rem', fontSize: '0.8rem', opacity: 0.7 }}>
            <span>{percentage}%</span>
          </div>
        </div>

        <p className="text-small" style={{ opacity: 0.6, animation: 'pulse 2s infinite' }}>
          {percentage < 30 ? 'Despertando a los DJ...' : 
           percentage < 60 ? 'Afinando los bajos...' : 
           percentage < 90 ? 'Cargando temazos...' : 
           percentage===100?'¡Todo listo!':'¡Casi listos!'}
        </p>
      </div>

      <style>{`
        @keyframes pulse { 0%, 100% { opacity: 0.6; } 50% { opacity: 1; } }
      `}</style>
    </div>
  );
}
