import { CosmosClient } from '@azure/cosmos';
import { Test, TestingModule } from '@nestjs/testing';
import { COSMOS_DB_MODULE_OPTIONS } from './cosmos-db.constants';
import { AZURE_COSMOS_DB_ENTITY } from './cosmos-db.decorators';
import { AzureCosmosDbModule } from './cosmos-db.module';
import { AzureCosmosDbCoreModule } from './cosmos-db-core.module';
import { AzureCosmosDbOptions } from './cosmos-db.interface';
import { getConnectionToken, getModelToken } from './cosmos-db.utils';

jest.mock('@azure/cosmos', () => ({
  ...jest.requireActual('@azure/cosmos'),
  CosmosClient: jest.fn(),
}));

const MockCosmosClient = CosmosClient as unknown as jest.Mock;

class Event {
  id: string;
}

Reflect.defineMetadata(AZURE_COSMOS_DB_ENTITY, { PartitionKey: 'id' }, Event);

interface MockCosmos {
  databases: { createIfNotExists: jest.Mock };
  database: jest.Mock;
  databaseHandle: {
    containers: { createIfNotExists: jest.Mock };
    container: jest.Mock;
  };
  containerHandle: { id: string };
}

function mockCosmosClient(): MockCosmos {
  const containerHandle = { id: 'events' };
  const databaseHandle = {
    containers: {
      createIfNotExists: jest.fn().mockResolvedValue({ container: containerHandle }),
    },
    container: jest.fn().mockReturnValue(containerHandle),
  };
  const client = {
    databases: {
      createIfNotExists: jest.fn().mockResolvedValue({ database: databaseHandle }),
    },
    database: jest.fn().mockReturnValue(databaseHandle),
  };
  MockCosmosClient.mockImplementation(function () {
    return client;
  });
  return { ...client, databaseHandle, containerHandle };
}

const baseOptions = {
  dbName: 'test-db',
  endpoint: 'https://example.documents.azure.com:443/',
  key: 'readonly-key',
};

describe('Azure Cosmos DB createIfNotExists option', () => {
  beforeEach(() => {
    MockCosmosClient.mockReset();
  });

  describe('AzureCosmosDbCoreModule.forRoot', () => {
    it('creates the database by default', async () => {
      const { databases, databaseHandle, database } = mockCosmosClient();
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AzureCosmosDbCoreModule.forRoot(baseOptions)],
      }).compile();

      expect(moduleRef.get(getConnectionToken())).toBe(databaseHandle);
      expect(databases.createIfNotExists).toHaveBeenCalledWith({ id: 'test-db' });
      expect(database).not.toHaveBeenCalled();
      expect(MockCosmosClient).toHaveBeenCalledWith(
        expect.not.objectContaining({ createIfNotExists: expect.anything() }),
      );
    });

    it('skips creating the database when createIfNotExists is false', async () => {
      const { databases, databaseHandle, database } = mockCosmosClient();
      const moduleRef = await Test.createTestingModule({
        imports: [
          AzureCosmosDbCoreModule.forRoot({
            ...baseOptions,
            createIfNotExists: false,
          }),
        ],
      }).compile();

      expect(moduleRef.get(getConnectionToken())).toBe(databaseHandle);
      expect(database).toHaveBeenCalledWith('test-db');
      expect(databases.createIfNotExists).not.toHaveBeenCalled();
      expect(moduleRef.get(COSMOS_DB_MODULE_OPTIONS)).toEqual(expect.objectContaining({ createIfNotExists: false }));
      const clientOptions = MockCosmosClient.mock.calls[0][0];
      expect(clientOptions).not.toHaveProperty('createIfNotExists');
      expect(clientOptions).not.toHaveProperty('dbName');
    });
  });

  describe('AzureCosmosDbCoreModule.forRootAsync', () => {
    it('skips creating the database when createIfNotExists is false', async () => {
      const { databases, databaseHandle, database } = mockCosmosClient();
      const moduleRef = await Test.createTestingModule({
        imports: [
          AzureCosmosDbCoreModule.forRootAsync({
            useFactory: () => ({
              ...baseOptions,
              createIfNotExists: false,
            }),
          }),
        ],
      }).compile();

      expect(moduleRef.get(getConnectionToken())).toBe(databaseHandle);
      expect(database).toHaveBeenCalledWith('test-db');
      expect(databases.createIfNotExists).not.toHaveBeenCalled();
    });
  });

  describe('AzureCosmosDbModule.forFeature', () => {
    it('creates containers by default', async () => {
      const { databaseHandle, containerHandle } = mockCosmosClient();
      const moduleRef = await Test.createTestingModule({
        imports: [AzureCosmosDbModule.forRoot(baseOptions), AzureCosmosDbModule.forFeature([{ dto: Event }])],
      }).compile();

      expect(moduleRef.get(getModelToken('Event'))).toBe(containerHandle);
      expect(databaseHandle.containers.createIfNotExists).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'events' }),
      );
      expect(databaseHandle.container).not.toHaveBeenCalled();
    });

    const rootModules = [
      ['forRoot', (options: AzureCosmosDbOptions) => AzureCosmosDbModule.forRoot(options)],
      [
        'forRootAsync',
        (options: AzureCosmosDbOptions) => AzureCosmosDbModule.forRootAsync({ useFactory: () => options }),
      ],
    ] as const;

    for (const [label, rootModule] of rootModules) {
      it(`does not create containers with ${label} when createIfNotExists is false`, async () => {
        const { databaseHandle, containerHandle } = mockCosmosClient();
        const moduleRef = await Test.createTestingModule({
          imports: [
            rootModule({ ...baseOptions, createIfNotExists: false }),
            AzureCosmosDbModule.forFeature([{ dto: Event }]),
          ],
        }).compile();

        expect(moduleRef.get(getModelToken('Event'))).toBe(containerHandle);
        expect(databaseHandle.container).toHaveBeenCalledWith('events');
        expect(databaseHandle.containers.createIfNotExists).not.toHaveBeenCalled();
      });
    }
  });
});
