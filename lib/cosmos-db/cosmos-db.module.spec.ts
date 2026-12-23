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

class Report {
  id: string;
}

Reflect.defineMetadata(AZURE_COSMOS_DB_ENTITY, { PartitionKey: 'id' }, Event);
Reflect.defineMetadata(AZURE_COSMOS_DB_ENTITY, { PartitionKey: 'id' }, Report);

interface MockCosmos {
  databases: { createIfNotExists: jest.Mock };
  database: jest.Mock;
  databaseHandle: {
    containers: { createIfNotExists: jest.Mock };
    container: jest.Mock;
  };
  containerHandle: { id: string };
}

function createMockCosmosClient(): MockCosmos & { client: Record<string, unknown> } {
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
  return { ...client, client, databaseHandle, containerHandle };
}

function mockCosmosClient(): MockCosmos {
  const { client, ...mock } = createMockCosmosClient();
  MockCosmosClient.mockImplementation(function () {
    return client;
  });
  return mock;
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

    const connectionOrders = [
      ['default first', 'default-first'],
      ['reports first', 'reports-first'],
    ] as const;

    for (const [label, order] of connectionOrders) {
      it(`keeps options separate per connection (${label})`, async () => {
        const defaultClient = createMockCosmosClient();
        const reportsClient = createMockCosmosClient();
        MockCosmosClient.mockImplementation((options: { endpoint: string }) =>
          options.endpoint.includes('reports') ? reportsClient.client : defaultClient.client,
        );

        const defaultRoot = AzureCosmosDbModule.forRoot(baseOptions);
        const reportsRoot = AzureCosmosDbModule.forRoot({
          ...baseOptions,
          dbName: 'reports-db',
          endpoint: 'https://reports.documents.azure.com:443/',
          connectionName: 'reports',
          createIfNotExists: false,
        });
        const roots = order === 'reports-first' ? [reportsRoot, defaultRoot] : [defaultRoot, reportsRoot];

        const moduleRef = await Test.createTestingModule({
          imports: [
            ...roots,
            AzureCosmosDbModule.forFeature([{ dto: Event }]),
            AzureCosmosDbModule.forFeature([{ dto: Report }], 'reports'),
          ],
        }).compile();

        expect(moduleRef.get(getModelToken('Event'))).toBe(defaultClient.containerHandle);
        expect(defaultClient.databaseHandle.containers.createIfNotExists).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'events' }),
        );
        expect(defaultClient.databaseHandle.container).not.toHaveBeenCalled();

        expect(moduleRef.get(getModelToken('Report'))).toBe(reportsClient.containerHandle);
        expect(reportsClient.databaseHandle.container).toHaveBeenCalledWith('reports');
        expect(reportsClient.databaseHandle.containers.createIfNotExists).not.toHaveBeenCalled();
      });
    }

    it('keeps options separate per connection with forRootAsync', async () => {
      const defaultClient = createMockCosmosClient();
      const reportsClient = createMockCosmosClient();
      MockCosmosClient.mockImplementation((options: { endpoint: string }) =>
        options.endpoint.includes('reports') ? reportsClient.client : defaultClient.client,
      );

      const moduleRef = await Test.createTestingModule({
        imports: [
          AzureCosmosDbModule.forRootAsync({
            connectionName: 'reports',
            useFactory: () => ({
              ...baseOptions,
              endpoint: 'https://reports.documents.azure.com:443/',
              createIfNotExists: false,
            }),
          }),
          AzureCosmosDbModule.forRootAsync({ useFactory: () => baseOptions }),
          AzureCosmosDbModule.forFeature([{ dto: Event }]),
          AzureCosmosDbModule.forFeature([{ dto: Report }], 'reports'),
        ],
      }).compile();

      expect(moduleRef.get(getModelToken('Event'))).toBe(defaultClient.containerHandle);
      expect(moduleRef.get(getModelToken('Report'))).toBe(reportsClient.containerHandle);
      expect(defaultClient.databaseHandle.containers.createIfNotExists).toHaveBeenCalledTimes(1);
      expect(reportsClient.databaseHandle.container).toHaveBeenCalledWith('reports');
      expect(reportsClient.databases.createIfNotExists).not.toHaveBeenCalled();
      expect(reportsClient.databaseHandle.containers.createIfNotExists).not.toHaveBeenCalled();
    });

    it('works with a connection provider and no forRoot', async () => {
      const { databaseHandle, containerHandle } = mockCosmosClient();
      const connectionToken = getConnectionToken('custom');

      const moduleRef = await Test.createTestingModule({
        imports: [
          {
            module: class CustomCosmosConnectionModule {},
            global: true,
            providers: [{ provide: connectionToken, useValue: databaseHandle }],
            exports: [connectionToken],
          },
          AzureCosmosDbModule.forFeature([{ dto: Event }], 'custom'),
        ],
      }).compile();

      expect(moduleRef.get(getModelToken('Event'))).toBe(containerHandle);
      expect(databaseHandle.containers.createIfNotExists).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'events' }),
      );
    });
  });
});
