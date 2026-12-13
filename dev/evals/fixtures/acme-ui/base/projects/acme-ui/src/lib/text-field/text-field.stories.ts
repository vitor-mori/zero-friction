import type { Meta } from '@storybook/angular';
import { TextFieldComponent } from './text-field.component';
export default { title: 'Components/Text field', component: TextFieldComponent } as Meta;
export const Complete = { args: { label: 'Name', hint: 'As on your ID' } };
