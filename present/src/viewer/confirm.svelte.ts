/** A control that asks once more: the first click arms it for a few seconds, the second within them acts. */
export class Confirm {
  armed = $state(false);
  #timer = 0;

  press(act: () => void) {
    window.clearTimeout(this.#timer);
    if (this.armed) {
      this.armed = false;
      act();
      return;
    }
    this.armed = true;
    this.#timer = window.setTimeout(() => (this.armed = false), 3000);
  }

  cancel() {
    window.clearTimeout(this.#timer);
    this.armed = false;
  }
}
