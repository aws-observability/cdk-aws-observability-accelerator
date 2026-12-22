import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

export async function getSSMSecureString(parameterName: string, region: string): Promise<string> {
    const client = new SSMClient({ region });
    try {
        const { Parameter } = await client.send(new GetParameterCommand({
            Name: parameterName,
            WithDecryption: true
        }));
        if (!Parameter?.Value) {
            throw new Error(`SSM parameter '${parameterName}' has no value in ${region}`);
        }
        return Parameter.Value;
    } finally {
        client.destroy();
    }
}
