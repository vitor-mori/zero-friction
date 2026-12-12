import { Component, input, ChangeDetectionStrategy } from '@angular/core';

@Component({
  selector: 'orb-badge',
  template: `<span class="badge">{{ label() }}</span>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Badge {
  label = input.required<string>();
}
