import { Component, EventEmitter, Input, Output } from '@angular/core';

export type BadgeTone = 'neutral' | 'primary' | 'danger';

@Component({
  selector: 'acme-badge',
  standalone: true,
  template: `
    <span class="acme-badge" [class]="'acme-badge acme-badge--' + tone" role="status">
      <ng-content />
      @if (count !== null) { <span class="acme-badge__count">{{ countLabel }}</span> }
      @if (dismissible) { <button class="acme-badge__dismiss" aria-label="Remover" (click)="dismiss()">×</button> }
    </span>`,
  styleUrl: './badge.component.scss',
})
export class BadgeComponent {
  /** Color of the badge. */
  @Input() tone: BadgeTone = 'neutral';
  /** Number shown next to the label; above `max` it shows "<max>+". */
  @Input() count: number | null = null;
  @Input() max = 99;
  /** Shows a remove button that emits `dismissed`. */
  @Input() dismissible = false;
  @Output() dismissed = new EventEmitter<void>();

  get countLabel(): string {
    return this.count !== null && this.count > this.max ? `${this.max}+` : String(this.count);
  }

  dismiss(): void {
    this.dismissed.emit();
  }
}
