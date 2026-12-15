async function listIndexes(collection) {
  return collection.indexes().catch((error) => {
    if (error.code === 26 || error.codeName === 'NamespaceNotFound') return [];
    throw error;
  });
}

export async function migrateParkingLayoutIndexes(collection) {
  const indexes = await listIndexes(collection);
  const obsoleteIndexes = indexes.filter((index) =>
    index.unique &&
    index.key?.dealership === 1 &&
    Object.keys(index.key).length === 1
  );

  for (const index of obsoleteIndexes) {
    await collection.dropIndex(index.name);
  }

  await collection.createIndex({ dealership: 1, name: 1 }, { unique: true });
}

export async function migrateParkingSlotIndexes(collection) {
  const indexes = await listIndexes(collection);
  const obsoleteIndexes = indexes.filter((index) =>
    index.unique &&
    index.key?.code === 1 &&
    index.key?.parkingLot !== 1
  );

  for (const index of obsoleteIndexes) {
    await collection.dropIndex(index.name);
  }

  await collection.createIndex(
    { dealership: 1, parkingLot: 1, code: 1 },
    { unique: true }
  );
}
