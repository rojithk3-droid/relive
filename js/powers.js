// Online edition: no superpowers. The same interface as the full game, doing nothing.
export class Powers {
  constructor(game) { this.g = game; this.remote = new Map(); this.swing = null; this.busy = false; }
  stateFor() { return {}; }
  applyReact() { return false; }
  remoteState() {} onRemote() {} onLeave() {} preUpdate() {} update() {} lateUpdate() {} become() {}
  command() { this.g.ui.toast('Powers are not part of the online version.'); }
}
