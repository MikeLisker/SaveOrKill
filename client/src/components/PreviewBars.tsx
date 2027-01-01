const heights = [13,23,37,28,45,68,31,54,76,95,59,36,65,87,50,27];

export default function PreviewBars({progress = 1}: {progress?:number}) {
  return (
    <span className="preview-bars" aria-hidden="true">
      {heights.map((height, i) => (
        <i key={i} data-lit={heights.length - i <= Math.ceil(progress * heights.length)}
          style={{height: height + '%', animationDelay: -i * .37 + 's'}} />
      ))}
    </span>
  );
}
