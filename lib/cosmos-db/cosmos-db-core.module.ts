import { CosmosClient } from '@azure/cosmos';
import { DynamicModule, Global, Module, Provider } from '@nestjs/common';
import { defer } from 'rxjs';
import {
  AzureCosmosDbModuleAsyncOptions,
  AzureCosmosDbOptions,
  AzureCosmosDbOptionsFactory,
} from './cosmos-db.interface';
import { getConnectionToken, getModuleOptionsToken, getuserAgentSuffix, handleRetry } from './cosmos-db.utils';

@Global()
@Module({})
export class AzureCosmosDbCoreModule {
  static forRoot(options: AzureCosmosDbOptions): DynamicModule {
    const { dbName, retryAttempts, retryDelay, connectionName, createIfNotExists = true, ...cosmosDbOptions } = options;

    const cosmosConnectionName = getConnectionToken(connectionName);
    const moduleOptionsToken = getModuleOptionsToken(connectionName);

    const connectionProvider = {
      provide: cosmosConnectionName,
      useFactory: async (): Promise<any> =>
        await defer(async () => {
          cosmosDbOptions.userAgentSuffix = await getuserAgentSuffix();
          const client = new CosmosClient(cosmosDbOptions);
          if (!createIfNotExists) {
            return client.database(dbName);
          }
          const dbResponse = await client.databases.createIfNotExists({
            id: dbName,
          });
          return dbResponse.database;
        })
          .pipe(handleRetry(retryAttempts, retryDelay))

          // TODO: migrate from .toPromise().
          .toPromise(),
    };

    const moduleOptionsProvider = {
      provide: moduleOptionsToken,
      useValue: options,
    };

    return {
      module: AzureCosmosDbCoreModule,
      providers: [moduleOptionsProvider, connectionProvider],
      exports: [moduleOptionsProvider, connectionProvider],
    };
  }

  static forRootAsync(options: AzureCosmosDbModuleAsyncOptions): DynamicModule {
    const cosmosConnectionName = getConnectionToken(options.connectionName);
    const moduleOptionsToken = getModuleOptionsToken(options.connectionName);

    const connectionProvider = {
      provide: cosmosConnectionName,
      useFactory: async (cosmosModuleOptions: AzureCosmosDbOptions): Promise<any> => {
        const {
          dbName,
          retryAttempts,
          retryDelay,
          connectionName,
          createIfNotExists = true,
          ...cosmosOptions
        } = cosmosModuleOptions;

        return await defer(async () => {
          cosmosOptions.userAgentSuffix = await getuserAgentSuffix();
          const client = new CosmosClient(cosmosOptions);
          if (!createIfNotExists) {
            return client.database(dbName);
          }
          const dbResponse = await client.databases.createIfNotExists({
            id: dbName,
          });
          return dbResponse.database;
        })
          .pipe(handleRetry(retryAttempts, retryDelay))

          // TODO: migrate from .toPromise().
          .toPromise();
      },
      inject: [moduleOptionsToken],
    };
    const asyncProviders = this.createAsyncProviders(options);
    return {
      module: AzureCosmosDbCoreModule,
      imports: options.imports,
      providers: [...asyncProviders, connectionProvider],
      exports: [connectionProvider, moduleOptionsToken],
    };
  }

  private static createAsyncProviders(options: AzureCosmosDbModuleAsyncOptions): Provider[] {
    if (options.useExisting || options.useFactory) {
      return [this.createAsyncOptionsProvider(options)];
    }
    const useClass = options.useClass;
    return [
      this.createAsyncOptionsProvider(options),
      {
        provide: useClass,
        useClass,
      },
    ];
  }

  private static createAsyncOptionsProvider(options: AzureCosmosDbModuleAsyncOptions): Provider {
    const moduleOptionsToken = getModuleOptionsToken(options.connectionName);
    if (options.useFactory) {
      return {
        provide: moduleOptionsToken,
        useFactory: options.useFactory,
        inject: options.inject || [],
      };
    }
    // `as Type<AzureCosmosDbOptionsFactory>` is a workaround for microsoft/TypeScript#31603
    const inject = [options.useClass || options.useExisting];
    return {
      provide: moduleOptionsToken,
      useFactory: async (optionsFactory: AzureCosmosDbOptionsFactory) =>
        await optionsFactory.createAzureCosmosDbOptions(),
      inject,
    };
  }
}
