/**
 * Monotonic render generations for one view instance. A slow asynchronous
 * enhancement may only replace the output of the render that started it; a
 * newer render makes every older generation stale.
 */
export class RenderGeneration {
  private current = 0;

  next(): number {
    this.current += 1;
    return this.current;
  }

  isCurrent(id: number): boolean {
    return id === this.current;
  }
}
