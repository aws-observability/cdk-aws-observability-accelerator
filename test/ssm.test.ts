import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { getSSMSecureString } from '../lib/multi-acc-new-eks-mixed-observability-pattern/get-ssm-securestring';

afterEach(() => jest.restoreAllMocks());

test('reads the decrypted pipeline configuration with SDK v3', async () => {
    const send = jest.spyOn(SSMClient.prototype, 'send')
        .mockImplementationOnce(async () => ({ Parameter: { Value: '{"context":{}}' } }));
    const name = '/cdk-accelerator/cdk-context';

    await expect(getSSMSecureString(name, 'us-west-2')).resolves.toBe('{"context":{}}');
    const command = send.mock.calls[0][0];
    expect(command).toBeInstanceOf(GetParameterCommand);
    expect(command.input).toEqual({ Name: name, WithDecryption: true });
});

test('reports a missing parameter value before the pipeline tries to parse it', async () => {
    jest.spyOn(SSMClient.prototype, 'send').mockImplementationOnce(async () => ({}));
    await expect(getSSMSecureString('/config', 'us-west-2')).rejects.toThrow("SSM parameter '/config' has no value");
});
