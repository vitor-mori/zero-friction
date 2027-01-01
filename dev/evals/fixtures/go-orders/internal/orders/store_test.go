package orders

import "testing"

func TestItemZero(t *testing.T) {
	if (Item{}).Qty != 0 {
		t.Fatal("zero value")
	}
}
