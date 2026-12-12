import type { Meta, StoryObj } from '@storybook/angular';
import { ButtonComponent } from './button.component';

const meta: Meta<ButtonComponent> = { title: 'Components/Button', component: ButtonComponent };
export default meta;

export const Complete: StoryObj<ButtonComponent> = { args: { kind: 'primary' } };
