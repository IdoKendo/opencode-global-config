export function publish(parcel, transport) {
  return transport.submit({ id: parcel.id, weight: parcel.grams });
}
