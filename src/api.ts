// Every call here is made on page load or right after something you press. Nothing repeats on a timer.

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(status: number, message: string, data: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function parse(res: Response) {
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const msg =
      data?.error ||
      (res.status === 404
        ? "The API is not running. Start the site with netlify dev."
        : "Something went wrong on our side. Try again.");
    throw new ApiError(res.status, msg, data);
  }
  return data;
}

export async function getJson<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { headers: { accept: "application/json" } });
  } catch {
    throw new ApiError(0, "You seem to be offline. Check your connection and reload.", null);
  }
  return parse(res);
}

export async function postJson<T>(path: string, body: unknown = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "You seem to be offline. Nothing was saved. Check your connection and try again.", null);
  }
  return parse(res);
}

export async function postBytes<T>(path: string, bytes: Blob, type: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: { "content-type": type }, body: bytes });
  } catch {
    throw new ApiError(0, "You seem to be offline. Check your connection and try again.", null);
  }
  return parse(res);
}
