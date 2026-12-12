import assert from 'node:assert/strict'
import { test } from 'node:test'

import worker from './index.js'

class MemoryDatabase {
  constructor() {
    this.locations = new Map()
    this.images = new Map()
  }

  prepare(query) {
    const database = this
    let values = []

    return {
      bind(...parameters) {
        values = parameters
        return this
      },
      async run() {
        if (query.startsWith('INSERT INTO locations')) {
          const [id, longitude, latitude, title, description, beer_date, beer_name, venue] = values
          database.locations.set(id, {
            id,
            longitude,
            latitude,
            title,
            description,
            beer_date,
            beer_name,
            venue,
            created_at: '2026-12-12T00:00:00Z',
            updated_at: '2026-12-12T00:00:00Z'
          })
          return { meta: { changes: 1 } }
        }

        if (query.startsWith('UPDATE locations')) {
          const [title, description, beer_date, beer_name, venue, id] = values
          const location = database.locations.get(id)
          if (!location) return { meta: { changes: 0 } }
          Object.assign(location, { title, description, beer_date, beer_name, venue })
          return { meta: { changes: 1 } }
        }

        if (query.startsWith('INSERT INTO location_images')) {
          const [locationId, slot, objectKey, contentType] = values
          database.images.set(`${locationId}:${slot}`, {
            location_id: locationId,
            slot,
            object_key: objectKey,
            content_type: contentType,
            updated_at: '2026-12-12T00:00:00.000Z'
          })
          return { meta: { changes: 1 } }
        }

        if (query.startsWith('DELETE FROM locations')) {
          const [id] = values
          database.locations.delete(id)
          for (const [key, image] of database.images) {
            if (image.location_id === id) database.images.delete(key)
          }
          return { meta: { changes: 1 } }
        }

        throw new Error(`Unexpected database query: ${query}`)
      },
      async first() {
        if (query.includes('SELECT id, title FROM locations')) {
          const location = database.locations.get(values[0])
          return location ? { id: location.id, title: location.title } : null
        }
        if (query.includes('SELECT id FROM locations')) {
          return database.locations.has(values[0]) ? { id: values[0] } : null
        }
        if (
          (query.includes('SELECT object_key FROM location_images') ||
            query.includes('SELECT object_key, content_type FROM location_images')) &&
          values.length === 2
        ) {
          return database.images.get(`${values[0]}:${values[1]}`) || null
        }
        if (query.includes('SELECT object_key FROM location_images')) {
          return [...database.images.values()].find((image) => image.location_id === values[0]) || null
        }
        if (query.includes('SELECT updated_at FROM location_images')) {
          const image = database.images.get(`${values[0]}:${values[1]}`)
          return image ? { updated_at: image.updated_at } : null
        }
        throw new Error(`Unexpected database query: ${query}`)
      },
      async all() {
        if (query.includes('FROM locations ORDER BY')) {
          return { results: [...database.locations.values()] }
        }
        if (query.includes('FROM location_images ORDER BY')) {
          return { results: [...database.images.values()] }
        }
        if (query.includes('SELECT object_key FROM location_images')) {
          return {
            results: [...database.images.values()]
              .filter((image) => image.location_id === values[0])
          }
        }
        throw new Error(`Unexpected database query: ${query}`)
      }
    }
  }
}

class MemoryBucket {
  constructor() {
    this.objects = new Map()
  }

  async put(key, value) {
    this.objects.set(key, new Uint8Array(value))
  }

  async get(key) {
    const value = this.objects.get(key)
    if (!value) return null

    return {
      body: new Blob([value]).stream(),
      httpEtag: '"test-etag"',
      writeHttpMetadata(headers) {
        headers.set('Content-Type', 'image/webp')
      }
    }
  }

  async delete(key) {
    this.objects.delete(key)
  }
}

function createEnvironment() {
  return {
    DB: new MemoryDatabase(),
    IMAGES: new MemoryBucket(),
    ASSETS: { fetch: () => new Response('asset') }
  }
}

function jsonRequest(path, method, body) {
  return new Request(`https://example.test${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
}

test('creates and lists a saved location', async () => {
  const env = createEnvironment()
  const createResponse = await worker.fetch(
    jsonRequest('/api/locations', 'POST', {
      longitude: 8.6,
      latitude: 50.1,
      title: 'Family trip',
      description: 'A saved place',
      beer_date: '2024-06-09',
      beer_name: 'Riverside IPA',
      venue: 'Traitors Gate Pub'
    }),
    env
  )

  assert.equal(createResponse.status, 201)
  const created = await createResponse.json()
  assert.equal(created.longitude, 8.6)
  assert.equal(created.latitude, 50.1)
  assert.equal(created.title, 'Family trip')
  assert.equal(created.beer_name, 'Riverside IPA')

  const listResponse = await worker.fetch(
    new Request('https://example.test/api/locations'),
    env
  )
  const locations = await listResponse.json()

  assert.equal(listResponse.status, 200)
  assert.equal(locations.length, 1)
  assert.equal(locations[0].id, created.id)
})

test('rejects invalid coordinates, incomplete locations, and unsupported uploads', async () => {
  const env = createEnvironment()
  const invalidLocation = await worker.fetch(
    jsonRequest('/api/locations', 'POST', { longitude: 181, latitude: 50 }),
    env
  )
  assert.equal(invalidLocation.status, 400)
  assert.equal(env.DB.locations.size, 0)

  const incompleteLocation = await worker.fetch(
    jsonRequest('/api/locations', 'POST', {
      longitude: 8.6,
      latitude: 50.1,
      title: 'Family trip'
    }),
    env
  )
  assert.equal(incompleteLocation.status, 400)
  assert.equal(env.DB.locations.size, 0)

  const createResponse = await worker.fetch(
    jsonRequest('/api/locations', 'POST', {
      longitude: 8.6,
      latitude: 50.1,
      title: 'Family trip',
      description: 'A saved place',
      beer_date: '2024-06-09',
      beer_name: 'Riverside IPA',
      venue: 'Traitors Gate Pub'
    }),
    env
  )
  const location = await createResponse.json()
  const uploadResponse = await worker.fetch(new Request(
    `https://example.test/api/locations/${location.id}/images/1`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: new Uint8Array([1, 2, 3])
    }
  ), env)

  assert.equal(uploadResponse.status, 400)
  assert.equal(env.IMAGES.objects.size, 0)
})

test('rejects invalid beer dates', async () => {
  const env = createEnvironment()
  const createResponse = await worker.fetch(
    jsonRequest('/api/locations', 'POST', {
      longitude: 8.6,
      latitude: 50.1,
      title: 'Family trip',
      description: 'A saved place',
      beer_date: '2024-06-09',
      beer_name: 'Riverside IPA',
      venue: 'Traitors Gate Pub'
    }),
    env
  )
  const location = await createResponse.json()
  const updateResponse = await worker.fetch(
    jsonRequest(`/api/locations/${location.id}`, 'PATCH', {
      title: 'Prague, Czech Republic',
      description: 'A saved place',
      beer_date: '2026-02-30',
      beer_name: 'Pilsner Urquell',
      venue: 'Cafe'
    }),
    env
  )

  assert.equal(updateResponse.status, 400)
  assert.equal(env.DB.locations.get(location.id).beer_date, '2024-06-09')
})

test('serves imported JPEGs using their stored content type', async () => {
  const env = createEnvironment()
  const id = 'a0f4bd45-b87a-41f0-98ce-2c671a952b72'
  const imageKey = 'london-beer.jpeg'
  env.DB.locations.set(id, {
    id,
    longitude: -0.1277653,
    latitude: 51.5074456,
    title: 'London, England',
    description: '',
    beer_date: '2024-06-09',
    beer_name: 'Riverside IPA',
    venue: 'Traitors Gate Pub'
  })
  env.DB.images.set(`${id}:1`, {
    location_id: id,
    slot: 1,
    object_key: imageKey,
    content_type: 'image/jpeg',
    updated_at: '2026-12-12T00:00:00.000Z'
  })
  await env.IMAGES.put(imageKey, new Uint8Array([0xff, 0xd8, 0xff]))

  const response = await worker.fetch(
    new Request(`https://example.test/api/locations/${id}/images/1`),
    env
  )

  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/jpeg')
})

test('persists location details and replaces and removes its image', async () => {
  const env = createEnvironment()
  const createResponse = await worker.fetch(
    jsonRequest('/api/locations', 'POST', {
      longitude: 8.6,
      latitude: 50.1,
      title: 'Family trip',
      description: 'A saved place',
      beer_date: '2024-06-09',
      beer_name: 'Riverside IPA',
      venue: 'Traitors Gate Pub'
    }),
    env
  )
  const location = await createResponse.json()
  const updatedResponse = await worker.fetch(
    jsonRequest(`/api/locations/${location.id}`, 'PATCH', {
      title: 'Family trip',
      description: 'A saved place',
      beer_date: '2024-06-09',
      beer_name: 'Riverside IPA',
      venue: 'Traitors Gate Pub'
    }),
    env
  )
  assert.equal(updatedResponse.status, 200)

  const firstImage = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50
  ])
  const firstUpload = await worker.fetch(new Request(
    `https://example.test/api/locations/${location.id}/images/2`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'image/webp' },
      body: firstImage
    }
  ), env)
  assert.equal(firstUpload.status, 200)
  assert.equal(
    env.DB.images.get(`${location.id}:2`).object_key,
    `${location.id}/family-trip-1.webp`
  )

  const replacementImage = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x05, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, 0x01
  ])
  const replacementResponse = await worker.fetch(new Request(
    `https://example.test/api/locations/${location.id}/images/2`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'image/webp' },
      body: replacementImage
    }
  ), env)
  assert.equal(replacementResponse.status, 200)
  assert.equal(env.IMAGES.objects.size, 1)

  const uploaded = await replacementResponse.json()
  const imageResponse = await worker.fetch(
    new Request(`https://example.test${uploaded.url}`),
    env
  )

  assert.equal(imageResponse.status, 200)
  assert.equal(imageResponse.headers.get('content-type'), 'image/webp')
  assert.deepEqual(new Uint8Array(await imageResponse.arrayBuffer()), replacementImage)

  const listed = await worker.fetch(new Request('https://example.test/api/locations'), env)
  const [savedLocation] = await listed.json()
  assert.equal(savedLocation.title, 'Family trip')
  assert.equal(savedLocation.description, 'A saved place')
  assert.equal(savedLocation.beer_date, '2024-06-09')
  assert.equal(savedLocation.beer_name, 'Riverside IPA')
  assert.equal(savedLocation.venue, 'Traitors Gate Pub')
  assert.equal(savedLocation.images.length, 1)

  const deleteResponse = await worker.fetch(
    new Request(`https://example.test/api/locations/${location.id}`, { method: 'DELETE' }),
    env
  )
  assert.equal(deleteResponse.status, 200)
  assert.equal(env.DB.locations.size, 0)
  assert.equal(env.IMAGES.objects.size, 0)
})
