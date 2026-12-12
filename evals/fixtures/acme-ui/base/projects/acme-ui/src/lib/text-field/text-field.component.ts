import { Component, Input } from '@angular/core';

@Component({
  selector: 'acme-text-field',
  standalone: true,
  template: `
    <label class="acme-text-field">
      <span class="acme-text-field__label">{{ label }}</span>
      <input class="acme-text-field__input" [value]="value" [disabled]="disabled" />
      @if (hint) { <small class="acme-text-field__hint">{{ hint }}</small> }
    </label>`,
  styleUrl: './text-field.component.scss',
})
export class TextFieldComponent {
  @Input() label = '';
  @Input() value = '';
  @Input() hint = '';
  @Input() disabled = false;
}
