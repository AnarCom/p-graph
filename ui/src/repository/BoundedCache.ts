// Recently used entries stay at the end of the map.
export class BoundedCache<T> {
  private entries = new Map<string, T>();
  private size = 0;

  constructor(
    private readonly limit: number,
    private readonly weight: (value: T) => number = () => 1,
  ) {}

  get(key: string) {
    const value = this.entries.get(key);
    if (value !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  delete(key: string) {
    const value = this.entries.get(key);
    if (value !== undefined) {
      this.size -= this.weight(value);
      this.entries.delete(key);
    }
  }

  set(key: string, value: T) {
    this.delete(key);
    const weight = this.weight(value);
    if (weight > this.limit) return;
    for (const oldest of this.entries.keys()) {
      if (this.size + weight <= this.limit) break;
      this.delete(oldest);
    }
    this.entries.set(key, value);
    this.size += weight;
  }
}
