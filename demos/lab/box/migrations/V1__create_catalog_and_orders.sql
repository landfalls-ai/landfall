CREATE TABLE products (
  sku         VARCHAR(40)  NOT NULL PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  price_cents INT          NOT NULL
);

CREATE TABLE orders (
  id          BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  customer    VARCHAR(40)  NOT NULL,
  sku         VARCHAR(40)  NOT NULL,
  quantity    INT          NOT NULL,
  total_cents INT          NOT NULL,
  status      VARCHAR(20)  NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_orders_created_at (created_at),
  KEY idx_orders_customer (customer)
);
