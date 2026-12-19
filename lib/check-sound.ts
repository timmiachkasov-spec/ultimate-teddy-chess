// A tiny original D-minor descent; each note also slides down in pitch.
export function scheduleCheckMelody(ctx:AudioContext){
 const start=ctx.currentTime+.015;
 const notes=[587.33,440,349.23,293.66];
 notes.forEach((hz,i)=>{
  const at=start+i*.155, duration=i===notes.length-1?.31:.21;
  const tone=ctx.createOscillator(),gain=ctx.createGain();
  tone.type='triangle';
  tone.frequency.setValueAtTime(hz,at);
  tone.frequency.exponentialRampToValueAtTime(hz*.89,at+duration);
  gain.gain.setValueAtTime(.0001,at);
  gain.gain.linearRampToValueAtTime(.048,at+.013);
  gain.gain.exponentialRampToValueAtTime(.0001,at+duration);
  tone.connect(gain);gain.connect(ctx.destination);
  tone.start(at);tone.stop(at+duration+.01);
  tone.onended=()=>{tone.disconnect();gain.disconnect();};
 });
}
