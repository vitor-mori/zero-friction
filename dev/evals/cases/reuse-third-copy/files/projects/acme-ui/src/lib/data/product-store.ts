export interface Product {
  id: string;
  title: string;
  price: number;
}

/** In-memory store of products used by the playground and tests. */
export class ProductStore {
  private items: Product[] = [];

  list(): Product[] {
    return [...this.items];
  }

  get(id: string): Product | undefined {
    return this.items.find((item) => item.id === id);
  }

  add(item: Product): void {
    if (this.items.some((existing) => existing.id === item.id)) {
      throw new Error(`duplicate id ${item.id}`);
    }
    this.items = [...this.items, item];
  }

  update(id: string, changes: Partial<Product>): void {
    const index = this.items.findIndex((item) => item.id === id);
    if (index < 0) {
      throw new Error(`unknown id ${id}`);
    }
    this.items = this.items.map((item, i) => (i === index ? { ...item, ...changes, id } : item));
  }

  remove(id: string): void {
    this.items = this.items.filter((item) => item.id !== id);
  }
}
