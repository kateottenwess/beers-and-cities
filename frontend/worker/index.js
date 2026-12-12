const MAX_IMAGE_SIZE = 5 * 1024 * 1024
const MAX_JSON_SIZE = 16 * 1024

function jsonResponse(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  })
}

function errorResponse(message, status = 400) {
  return jsonResponse({ error: message }, status)
}

async function readJson(request) {
  const contentType = request.headers.get('content-type') || ''
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error('Request body must be JSON.')
  }

  const contentLength = Number(request.headers.get('content-length') || 0)
  if (contentLength > MAX_JSON_SIZE) {
    throw new Error('Request body is too large.')
  }

  const body = await request.json()
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Request body must be a JSON object.')
  }
  return body
}

function imageUrl(locationId, slot, updatedAt) {
  return `/api/locations/${encodeURIComponent(locationId)}/images/${slot}?v=${encodeURIComponent(updatedAt)}`
}

async function listLocations(db) {
  const [locationResult, imageResult] = await Promise.all([
    db.prepare(
      'SELECT id, longitude, latitude, title, description, beer_date, beer_name, venue, created_at, updated_at FROM locations ORDER BY created_at, id'
    ).all(),
    db.prepare(
      'SELECT location_id, slot, updated_at FROM location_images ORDER BY location_id, slot'
    ).all()
  ])

  const locations = locationResult.results.map((location) => ({
    ...location,
    images: []
  }))
  const byId = new Map(locations.map((location) => [location.id, location]))

  for (const image of imageResult.results) {
    const location = byId.get(image.location_id)
    if (location) {
      location.images.push({
        slot: image.slot,
        url: imageUrl(image.location_id, image.slot, image.updated_at)
      })
    }
  }

  return locations
}

function parseLocationId(value) {
  return /^[0-9a-f-]{36}$/i.test(value)
}

function isValidBeerDate(value) {
  if (value === '') return true
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false

  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

async function createLocation(request, env) {
  const body = await readJson(request)
  const longitude = body.longitude
  const latitude = body.latitude

  if (typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return errorResponse('Longitude must be between -180 and 180.')
  }
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return errorResponse('Latitude must be between -90 and 90.')
  }

  const id = crypto.randomUUID()
  await env.DB.prepare(
    'INSERT INTO locations (id, longitude, latitude) VALUES (?, ?, ?)'
  ).bind(id, longitude, latitude).run()

  return jsonResponse({
    id,
    longitude,
    latitude,
    title: '',
    description: '',
    beer_date: '',
    beer_name: '',
    venue: '',
    images: []
  }, 201)
}

async function updateLocation(request, env, id) {
  const body = await readJson(request)
  const title = body.title
  const description = body.description
  const beerDate = body.beer_date
  const beerName = body.beer_name
  const venue = body.venue

  if (typeof title !== 'string' || title.length > 120) {
    return errorResponse('Title must be text no longer than 120 characters.')
  }
  if (typeof description !== 'string' || description.length > 4000) {
    return errorResponse('Description must be text no longer than 4000 characters.')
  }
  if (
    typeof beerDate !== 'string' ||
    !isValidBeerDate(beerDate)
  ) {
    return errorResponse('Beer date must be a valid date in YYYY-MM-DD format.')
  }
  if (typeof beerName !== 'string' || beerName.length > 160) {
    return errorResponse('Beer name must be text no longer than 160 characters.')
  }
  if (typeof venue !== 'string' || venue.length > 200) {
    return errorResponse('Venue must be text no longer than 200 characters.')
  }

  const result = await env.DB.prepare(
    `UPDATE locations
     SET title = ?, description = ?, beer_date = ?, beer_name = ?, venue = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).bind(title.trim(), description.trim(), beerDate, beerName.trim(), venue.trim(), id).run()

  if (result.meta.changes === 0) {
    return errorResponse('Location not found.', 404)
  }

  return jsonResponse({
    id,
    title: title.trim(),
    description: description.trim(),
    beer_date: beerDate,
    beer_name: beerName.trim(),
    venue: venue.trim()
  })
}

async function readImage(request, env, id, slot) {
  const row = await env.DB.prepare(
    'SELECT object_key, content_type FROM location_images WHERE location_id = ? AND slot = ?'
  ).bind(id, slot).first()

  if (!row) return errorResponse('Image not found.', 404)

  const object = await env.IMAGES.get(row.object_key)
  if (!object) return errorResponse('Stored image is missing.', 404)

  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('Content-Type', row.content_type)
  headers.set('Cache-Control', 'private, max-age=300')
  headers.set('X-Content-Type-Options', 'nosniff')
  if (object.httpEtag) headers.set('ETag', object.httpEtag)

  if (request.headers.get('if-none-match') === object.httpEtag) {
    return new Response(null, { status: 304, headers })
  }

  return new Response(object.body, { headers })
}

async function readLimitedImage(request) {
  const contentType = (request.headers.get('content-type') || '').toLowerCase()
  if (!contentType.startsWith('image/webp')) {
    throw new Error('Images must be converted to WebP before upload.')
  }

  const contentLength = Number(request.headers.get('content-length') || 0)
  if (contentLength > MAX_IMAGE_SIZE) {
    throw new Error('The compressed image must be 5 MB or smaller.')
  }
  if (!request.body) throw new Error('An image file is required.')

  const reader = request.body.getReader()
  const chunks = []
  let totalSize = 0

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    totalSize += value.byteLength
    if (totalSize > MAX_IMAGE_SIZE) {
      await reader.cancel()
      throw new Error('The compressed image must be 5 MB or smaller.')
    }
    chunks.push(value)
  }

  const bytes = new Uint8Array(totalSize)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  const signature = new TextDecoder().decode(bytes.subarray(0, 12))
  if (signature.slice(0, 4) !== 'RIFF' || signature.slice(8, 12) !== 'WEBP') {
    throw new Error('The uploaded file is not a valid WebP image.')
  }

  return bytes
}

async function uploadImage(request, env, id, slot) {
  const location = await env.DB.prepare(
    'SELECT id FROM locations WHERE id = ?'
  ).bind(id).first()
  if (!location) return errorResponse('Location not found.', 404)

  const previousImage = await env.DB.prepare(
    'SELECT object_key FROM location_images WHERE location_id = ? AND slot = ?'
  ).bind(id, slot).first()
  const bytes = await readLimitedImage(request)
  const objectKey = `${id}/${slot}/${crypto.randomUUID()}.webp`
  await env.IMAGES.put(objectKey, bytes, {
    httpMetadata: {
      contentType: 'image/webp',
      cacheControl: 'private, max-age=300'
    }
  })

  try {
    await env.DB.prepare(
      `INSERT INTO location_images (location_id, slot, object_key, content_type, updated_at)
       VALUES (?, ?, ?, 'image/webp', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(location_id, slot)
       DO UPDATE SET object_key = excluded.object_key, content_type = excluded.content_type,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
    ).bind(id, slot, objectKey).run()
  } catch (error) {
    await env.IMAGES.delete(objectKey)
    throw error
  }

  let warning
  if (previousImage) {
    try {
      await env.IMAGES.delete(previousImage.object_key)
    } catch (error) {
      console.error('Could not delete the replaced image:', previousImage.object_key, error)
      warning = 'The new image was saved, but the replaced file could not be deleted.'
    }
  }

  const image = await env.DB.prepare(
    'SELECT updated_at FROM location_images WHERE location_id = ? AND slot = ?'
  ).bind(id, slot).first()

  return jsonResponse({ url: imageUrl(id, slot, image.updated_at), warning })
}

async function deleteLocation(env, id) {
  const location = await env.DB.prepare(
    'SELECT id FROM locations WHERE id = ?'
  ).bind(id).first()
  if (!location) return errorResponse('Location not found.', 404)

  const images = await env.DB.prepare(
    'SELECT object_key FROM location_images WHERE location_id = ?'
  ).bind(id).all()

  await env.DB.prepare('DELETE FROM locations WHERE id = ?').bind(id).run()

  const deletions = await Promise.allSettled(
    images.results.map((image) => env.IMAGES.delete(image.object_key))
  )
  const failures = deletions.filter((result) => result.status === 'rejected')
  if (failures.length > 0) {
    console.error('Some R2 images could not be deleted for location:', id, failures)
    return jsonResponse({
      deleted: true,
      warning: 'The location was removed, but one or more image files could not be deleted.'
    }, 500)
  }

  return jsonResponse({ deleted: true })
}

function validationError(error) {
  if (error instanceof SyntaxError) {
    return errorResponse('Request body contains invalid JSON.')
  }
  if (
    error.message === 'Request body must be JSON.' ||
    error.message === 'Request body must be a JSON object.' ||
    error.message === 'Request body is too large.' ||
    error.message === 'Images must be converted to WebP before upload.' ||
    error.message === 'An image file is required.' ||
    error.message === 'The compressed image must be 5 MB or smaller.' ||
    error.message === 'The uploaded file is not a valid WebP image.'
  ) {
    return errorResponse(error.message)
  }
  throw error
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }

    if (!env.DB || !env.IMAGES) {
      return errorResponse('Storage is not configured for this Worker.', 503)
    }

    try {
      if (url.pathname === '/api/locations' && request.method === 'GET') {
        return jsonResponse(await listLocations(env.DB))
      }

      if (url.pathname === '/api/locations' && request.method === 'POST') {
        return await createLocation(request, env)
      }

      const imageMatch = url.pathname.match(/^\/api\/locations\/([^/]+)\/images\/([1-3])$/)
      if (imageMatch) {
        const id = decodeURIComponent(imageMatch[1])
        const slot = Number(imageMatch[2])
        if (!parseLocationId(id)) return errorResponse('Invalid location ID.')

        if (request.method === 'GET') return await readImage(request, env, id, slot)
        if (request.method === 'PUT') return await uploadImage(request, env, id, slot)
      }

      const locationMatch = url.pathname.match(/^\/api\/locations\/([^/]+)$/)
      if (locationMatch) {
        const id = decodeURIComponent(locationMatch[1])
        if (!parseLocationId(id)) return errorResponse('Invalid location ID.')

        if (request.method === 'PATCH') return await updateLocation(request, env, id)
        if (request.method === 'DELETE') return await deleteLocation(env, id)
      }

      return errorResponse('API route not found.', 404)
    } catch (error) {
      try {
        return validationError(error)
      } catch (unexpectedError) {
        console.error('Storage API request failed:', unexpectedError)
        return errorResponse('Storage request failed. Please try again.', 500)
      }
    }
  }
}
