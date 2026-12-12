package com.example.orders;

import java.util.List;
import org.springframework.stereotype.Service;

@Service
public class OrderService {
    public List<Order> list() { return List.of(new Order("A-1", 3)); }
}
