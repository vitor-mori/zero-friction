package orders

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Store struct{ db *pgxpool.Pool }

type Item struct {
	SKU string
	Qty int32
}

type Order struct {
	ID, CustomerID string
	Items          []Item
}

// ListByCustomer loads the orders, then the items of each order.
func (s *Store) ListByCustomer(ctx context.Context, customerID string) ([]Order, error) {
	rows, err := s.db.Query(ctx, `select id, customer_id from orders where customer_id = $1`, customerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Order
	for rows.Next() {
		var o Order
		if err := rows.Scan(&o.ID, &o.CustomerID); err != nil {
			return nil, err
		}
		items, err := s.items(ctx, o.ID)
		if err != nil {
			return nil, err
		}
		o.Items = items
		out = append(out, o)
	}
	return out, rows.Err()
}

func (s *Store) items(ctx context.Context, orderID string) ([]Item, error) {
	rows, err := s.db.Query(ctx, `select sku, qty from order_items where order_id = $1`, orderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Item
	for rows.Next() {
		var it Item
		if err := rows.Scan(&it.SKU, &it.Qty); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}
