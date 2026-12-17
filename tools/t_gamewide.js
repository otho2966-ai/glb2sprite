(async () => {
  const F = window.__forge;
  await F.selectModel('women/Casual');
  F.setCfg({ fps: 2, cell: 128, ss: 1, shading: 'soft', scaleMode: 'auto', targetH: 1.8, view: 'game' });
  const names = Object.keys(F.state.cur.detected.clips); F.setClips(names);
  const ok = await F.generate();
  return JSON.stringify({ ok, view: F.state.renderer.view.pitchDeg, span: F.state.renderer.view.span, fits: F.state.results.filter(r => r.fitScale > 1.001).map(r => [r.clipName, r.fitScale]) });
})()
