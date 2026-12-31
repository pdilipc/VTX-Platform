// Server timers have unref(). In a browser a timer is a plain number.
Object.defineProperty(Number.prototype, "unref", { value() { return this; }, configurable: true });
export {};
