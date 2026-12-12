import type { Meta } from '@storybook/angular';
import { SelectComponent } from './select.component';
export default { title: 'Components/Select', component: SelectComponent } as Meta;
export const Complete = { args: { options: [{ value: 'br', label: 'Brazil' }, { value: 'pt', label: 'Portugal' }], clearable: true } };
