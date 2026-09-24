import * as SecureStore from 'expo-secure-store';

export const API_BASE_URL = 'https://leadmanage.royal300.com';

async function getHeaders() {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    const token = await SecureStore.getItemAsync('userToken');
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  } catch (err) {
    console.error('Error fetching token from SecureStore:', err);
  }
  return headers;
}

export async function apiGet(endpoint: string) {
  const headers = await getHeaders();
  const res = await fetch(`${API_BASE_URL}${endpoint}`, {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `GET request failed with status ${res.status}`);
  }
  return res.json();
}

export async function apiPost(endpoint: string, body: any) {
  const headers = await getHeaders();
  const res = await fetch(`${API_BASE_URL}${endpoint}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `POST request failed with status ${res.status}`);
  }
  return res.json();
}

export async function apiPatch(endpoint: string, body: any) {
  const headers = await getHeaders();
  const res = await fetch(`${API_BASE_URL}${endpoint}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `PATCH request failed with status ${res.status}`);
  }
  return res.json();
}

export async function apiDelete(endpoint: string, body?: any) {
  const headers = await getHeaders();
  const res = await fetch(`${API_BASE_URL}${endpoint}`, {
    method: 'DELETE',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `DELETE request failed with status ${res.status}`);
  }
  return res.json();
}
