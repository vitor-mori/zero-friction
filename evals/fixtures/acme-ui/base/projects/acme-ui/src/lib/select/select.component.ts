import { Component, EventEmitter, Input, Output } from '@angular/core';

export interface SelectOption { value: string; label: string; }

@Component({
  selector: 'acme-select',
  standalone: true,
  template: `
    <div class="acme-select" [class.acme-select--open]="open">
      <button class="acme-select__trigger" (click)="open = !open">{{ selectedLabel }}</button>
      @if (open) {
        <ul class="acme-select__list" role="listbox">
          @for (o of options; track o.value) { <li role="option" (click)="choose(o)">{{ o.label }}</li> }
        </ul>
      }
      @if (clearable && value) { <button class="acme-select__clear" (click)="choose(null)">×</button> }
    </div>`,
  styleUrl: './select.component.scss',
})
export class SelectComponent {
  @Input() options: SelectOption[] = [];
  @Input() value: string | null = null;
  @Input() clearable = false;
  @Output() valueChange = new EventEmitter<string | null>();
  open = false;

  get selectedLabel(): string {
    return this.options.find((o) => o.value === this.value)?.label ?? '';
  }

  choose(o: SelectOption | null): void {
    this.value = o?.value ?? null;
    this.open = false;
    this.valueChange.emit(this.value);
  }
}
