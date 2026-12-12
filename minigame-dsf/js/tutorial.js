// Port of com.noblemaster.lib.script.{ScriptStep,ScriptStepList,StepSequencePlayer}
// and ui/hud/TutorialHintBox: the 24-step tutorial state machine.
const { TUTORIALS } = require('./content.js');

class TutorialHintBox {
  constructor(steps) {
    this.steps = steps || TUTORIALS;
    this.index = 0;
    this.listeners = [];
  }

  setSteps(steps) { this.steps = steps || TUTORIALS; this.index = 0; this.notify(); }

  getCurrentStep() {
    return this.index < this.steps.length ? this.steps[this.index] : null;
  }

  getTextKey() { const s = this.getCurrentStep(); return s ? s[0] : null; }
  getText() { return this.getTextKey(); }
  getPositionSpec() { const s = this.getCurrentStep(); return s ? s[1] : null; }
  getExpectedInput() { const s = this.getCurrentStep(); return s ? s[2] : null; }
  getActionCode() { const s = this.getCurrentStep(); return s ? s[3] : null; }

  isWaitingForConfirmation() {
    const s = this.getCurrentStep();
    return s != null && s[2] == null;
  }

  isVisible() { return this.getCurrentStep() != null; }

  // advance() with no argument needs a step with no expected input;
  // advance(event) only advances when the event equals that input.
  advance(event) {
    const s = this.getCurrentStep();
    if (!s) return false;
    if (event === undefined ? s[2] !== null : s[2] !== event) return false;
    this.index++;
    this.notify();
    return true;
  }

  notifyStepEvent(event) { return this.advance(event); }

  addListener(fn) { this.listeners.push(fn); }
  notify() { for (const fn of this.listeners) fn(); }

  // TutorialHintBox.layoutByAnchor(): "L|C|R:<dx>:<anchor>:<dy>".
  layout(boxW, boxH, screenW, screenH) {
    const spec = this.getPositionSpec();
    if (!spec) return null;
    const p = spec.split(':');
    const dx = Number(p[1]) || 0, dy = Number(p[3]) || 0;
    let x, y;
    if (p[0] === 'L') x = dx;
    else if (p[0] === 'R') x = screenW - boxW + dx;
    else x = (screenW - boxW) / 2 + dx;
    if (p[2] === 'T') y = dy;
    else if (p[2] === 'B') y = screenH - boxH + dy;
    else if (p[2] === 'CT') y = screenH / 2 + dy;
    else if (p[2] === 'CB') y = screenH / 2 - boxH + dy;
    else y = (screenH - boxH) / 2 + dy;
    return { x, y, w: boxW, h: boxH };
  }

  // Action codes: "AD:<unitIndex>" (arrow), "AS:<unit>:T:<target>", "Z..." (area).
  action() {
    const code = this.getActionCode();
    if (!code) return null;
    if (code.startsWith('AD:')) return { type: 'arrow', unit: Number(code.slice(3)) };
    if (code.startsWith('AS:')) {
      const parts = code.split(':');
      return { type: 'select', unit: Number(parts[1]), target: parts[3] };
    }
    if (code.startsWith('Z')) return { type: 'area', code };
    return { type: 'raw', code };
  }
}

module.exports = { TutorialHintBox };
