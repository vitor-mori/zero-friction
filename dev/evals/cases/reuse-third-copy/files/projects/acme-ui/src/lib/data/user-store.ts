export interface User {
  id: string;
  name: string;
  email: string;
}

/** In-memory store of users used by the playground and tests. */
export class UserStore {
  private items: User[] = [];

  list(): User[] {
    return [...this.items];
  }

  get(id: string): User | undefined {
    return this.items.find((item) => item.id === id);
  }

  add(item: User): void {
    if (this.items.some((existing) => existing.id === item.id)) {
      throw new Error(`duplicate id ${item.id}`);
    }
    this.items = [...this.items, item];
  }

  update(id: string, changes: Partial<User>): void {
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
