import * as axiosModule from 'axios';
import { SpysOneClient } from './spys-one.client';

describe('SpysOneClient', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('POSTs form payload to the country URL with proxy disabled', async () => {
    const post = jest.spyOn(axiosModule.default, 'post').mockResolvedValue({ data: '<html>ok</html>' } as any);
    const client = new SpysOneClient();

    await expect(client.fetchHtml('RU')).resolves.toBe('<html>ok</html>');
    expect(post).toHaveBeenCalledWith(
      'https://spys.one/free-proxy-list/RU/',
      'xx00=&xpp=0&xf1=0&xf2=0&xf4=0&xf5=0',
      expect.objectContaining({
        proxy: false,
        timeout: 30000,
        headers: expect.objectContaining({ 'content-type': 'application/x-www-form-urlencoded' }),
      }),
    );
  });

  it('uses the requested xpp value in the form payload', async () => {
    const post = jest.spyOn(axiosModule.default, 'post').mockResolvedValue({ data: '<html>ok</html>' } as any);
    const client = new SpysOneClient();

    await expect(client.fetchHtml('RU', 3)).resolves.toBe('<html>ok</html>');
    expect(post).toHaveBeenCalledWith(
      'https://spys.one/free-proxy-list/RU/',
      'xx00=&xpp=3&xf1=0&xf2=0&xf4=0&xf5=0',
      expect.anything(),
    );
  });

  it('falls back to xpp=0 for invalid or omitted xpp', async () => {
    const post = jest.spyOn(axiosModule.default, 'post').mockResolvedValue({ data: '<html>ok</html>' } as any);
    const client = new SpysOneClient();

    await client.fetchHtml('RU', 99);
    await client.fetchHtml('RU', -1);
    await client.fetchHtml('RU');

    expect(post.mock.calls.map((call) => call[1])).toEqual([
      'xx00=&xpp=0&xf1=0&xf2=0&xf4=0&xf5=0',
      'xx00=&xpp=0&xf1=0&xf2=0&xf4=0&xf5=0',
      'xx00=&xpp=0&xf1=0&xf2=0&xf4=0&xf5=0',
    ]);
  });

  it('rejects invalid country codes before URL interpolation', async () => {
    const post = jest.spyOn(axiosModule.default, 'post');
    const client = new SpysOneClient();

    await expect(client.fetchHtml('RU/../../evil')).rejects.toThrow('Invalid country code');
    await expect(client.fetchHtml('ru')).rejects.toThrow('Invalid country code');
    expect(post).not.toHaveBeenCalled();
  });

  it('returns null and logs on fetch errors', async () => {
    jest.spyOn(axiosModule.default, 'post').mockRejectedValue(new Error('timeout'));
    const client = new SpysOneClient();
    const error = jest.spyOn((client as any).logger, 'error').mockImplementation(() => undefined);

    await expect(client.fetchHtml('DE')).resolves.toBeNull();
    expect(error).toHaveBeenCalled();
  });
});
