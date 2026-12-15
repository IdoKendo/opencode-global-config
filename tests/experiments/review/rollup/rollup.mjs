export async function rollup(pages, ledger, emit) {
  for await (const page of pages) {
    for (const account of page) {
      const balance = await ledger.read(account.id);
      emit(account.id, balance);
    }
  }
}
