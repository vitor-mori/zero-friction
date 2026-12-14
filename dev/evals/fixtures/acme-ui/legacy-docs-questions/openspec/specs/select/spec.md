# Select

## Requirements

### Requirement: Single selection
The select SHALL allow choosing one option and emit `valueChange`.

### Requirement: Clearable
When `clearable` is true and a value is set, a clear button SHALL be shown. TBD: does clearing emit `valueChange` with null?

### Requirement: Closing
The list SHALL close when an option is chosen and on blur (TBD: also on Escape?).
