import { LitElement, html, css } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { connectFeed, type FeedMessage } from '../socket/feed-socket.js';

@customElement('feed-list')
export class FeedList extends LitElement {
  static styles = css`:host { display: block; } ul { list-style: none; margin: 0; padding: 0; }`;

  @state() private messages: FeedMessage[] = [];

  connectedCallback() {
    super.connectedCallback();
    connectFeed((m) => { this.messages = [...this.messages, m]; });
  }

  render() {
    return html`<ul>${this.messages.map((m) => html`<li><feed-item .message=${m}></feed-item></li>`)}</ul>`;
  }
}
