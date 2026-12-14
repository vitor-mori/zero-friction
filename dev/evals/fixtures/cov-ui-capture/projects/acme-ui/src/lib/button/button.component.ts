import { Component, Input } from '@angular/core';

export type ButtonKind = 'primary' | 'ghost' | 'danger';

@Component({
  selector: 'acme-button',
  standalone: true,
  template: `<button class="acme-button" [class.acme-button--ghost]="kind === 'ghost'" [class.acme-button--danger]="kind === 'danger'" [disabled]="disabled"><ng-content /></button>`,
  styleUrl: './button.component.scss',
})
export class ButtonComponent {
  /** Visual style. */
  @Input() kind: ButtonKind = 'primary';
  @Input() disabled = false;
}
