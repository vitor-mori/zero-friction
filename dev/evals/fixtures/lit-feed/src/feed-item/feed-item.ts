import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import type { FeedMessage } from '../socket/feed-socket.js';

@customElement('feed-item')
export class FeedItem extends LitElement {
  @property({ attribute: false }) message?: FeedMessage;

  render() {
    const m = this.message;
    if (!m) return html``;
    return html`<style>:host { color: ${m.urgent ? 'crimson' : 'inherit'}; }</style>
      <strong>${m.author}</strong> <span>${m.text}</span> <time>${m.at}</time>`;
  }
}
