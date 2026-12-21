# Scaling to 100,000 Users

1. **Horizontal WebSocket Fan-Out**: Stateless API instances behind a WebSocket-capable load balancer subscribe to Redis Pub/Sub (`match:<id>:events`). Each instance fans out to its local `ws` connections.
2. **Database Read/Write Separation**: Single-writer transactional commits for `match_state` + `balls` (using `FOR UPDATE`), while `GET /api/matches/:id/balls?since=` and analytics queries can route to PostgreSQL read replicas or be cached in Redis per `seq`.
3. **Backpressure & Slow Consumers**: Connections exceeding 2 MB `bufferedAmount` are terminated (`1008`) to protect node memory.
4. **AI Queue Isolation**: Commentary generation uses a bounded queue and can be split into a dedicated worker process consuming from Redis Streams.
