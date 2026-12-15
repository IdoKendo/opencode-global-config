# Dispatch v1

Return a preview of the scheduled deliveries in input order, excluding cancelled orders.
Each delivery has a destination and its own shipping label. The caller passes the preview
directly to the printer. The printer pairs destinations with labels by array index.
The printer adapter and this preview are internal and ship together.
Each order already has one valid label. Only the preview is in scope.
