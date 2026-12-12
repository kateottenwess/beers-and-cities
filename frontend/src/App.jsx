import { useRef, useEffect, useState } from 'react'
import mapboxgl from 'mapbox-gl'

import 'mapbox-gl/dist/mapbox-gl.css'

import './App.css'

const INITIAL_CENTER = [8.8768, 50.0798]
const INITIAL_ZOOM = 4
const IMAGE_SLOTS = [1, 2, 3]

async function requestApi(url, options) {
  const response = await fetch(url, options)
  const contentType = response.headers.get('content-type') || ''

  if (!contentType.includes('application/json')) {
    throw new Error('The storage API did not return JSON. Check the Cloudflare Worker deployment and Access session.')
  }

  const result = await response.json()
  if (!response.ok) {
    const error = new Error(result.error || result.warning || 'The storage request failed.')
    error.deleted = Boolean(result.deleted)
    throw error
  }

  return result
}

async function convertImageToWebp(file) {
  if (!file.type.startsWith('image/')) {
    throw new Error('Choose an image file.')
  }

  const bitmap = await createImageBitmap(file)
  const maxDimension = 1600
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))

  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('Your browser could not prepare this image.')
  }

  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()

  const webp = await new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Your browser could not convert this image.'))
    }, 'image/webp', 0.82)
  })

  if (webp.type !== 'image/webp') {
    throw new Error('This browser could not convert the image to WebP.')
  }
  if (webp.size > 5 * 1024 * 1024) {
    throw new Error('The compressed image must be 5 MB or smaller.')
  }

  return webp
}

function createPinEditor(pin, onSave, onUpload) {
  const form = document.createElement('form')
  form.className = 'pin-editor'
  form.addEventListener('click', (event) => event.stopPropagation())

  const heading = document.createElement('h2')
  heading.className = 'pin-editor-heading'
  heading.textContent = pin.title || 'Location details'

  const titleLabel = document.createElement('label')
  titleLabel.textContent = 'Location name'
  const titleInput = document.createElement('input')
  titleInput.type = 'text'
  titleInput.maxLength = 120
  titleInput.placeholder = 'City, country'
  titleInput.value = pin.title
  titleLabel.append(titleInput)

  const descriptionLabel = document.createElement('label')
  descriptionLabel.textContent = 'Description'
  const descriptionInput = document.createElement('textarea')
  descriptionInput.maxLength = 4000
  descriptionInput.rows = 4
  descriptionInput.placeholder = 'Add a description'
  descriptionInput.value = pin.description
  descriptionLabel.append(descriptionInput)

  const beerDateLabel = document.createElement('label')
  beerDateLabel.textContent = 'Date beer was consumed'
  const beerDateInput = document.createElement('input')
  beerDateInput.type = 'date'
  beerDateInput.value = pin.beer_date || ''
  beerDateLabel.append(beerDateInput)

  const beerNameLabel = document.createElement('label')
  beerNameLabel.textContent = 'Beer name'
  const beerNameInput = document.createElement('input')
  beerNameInput.type = 'text'
  beerNameInput.maxLength = 160
  beerNameInput.value = pin.beer_name || ''
  beerNameLabel.append(beerNameInput)

  const venueLabel = document.createElement('label')
  venueLabel.textContent = 'Consumed at'
  const venueInput = document.createElement('input')
  venueInput.type = 'text'
  venueInput.maxLength = 200
  venueInput.value = pin.venue || ''
  venueLabel.append(venueInput)

  const imagesHeading = document.createElement('h3')
  imagesHeading.textContent = 'Photos'
  const imagesHelp = document.createElement('p')
  imagesHelp.className = 'pin-editor-help'
  imagesHelp.textContent = 'Choose up to three photos. Images are resized and converted to WebP before upload.'

  const imagesGrid = document.createElement('div')
  imagesGrid.className = 'pin-image-grid'

  IMAGE_SLOTS.forEach((slot) => {
    const imageCard = document.createElement('div')
    imageCard.className = 'pin-image-card'

    const preview = document.createElement('img')
    preview.alt = `Photo ${slot} for ${pin.title || 'this location'}`
    preview.hidden = true

    const placeholder = document.createElement('div')
    placeholder.className = 'pin-image-placeholder'
    placeholder.textContent = `Photo ${slot}`

    const currentImage = pin.images.find((image) => image.slot === slot)
    if (currentImage) {
      preview.src = currentImage.url
      preview.hidden = false
      placeholder.hidden = true
    }

    const fileLabel = document.createElement('label')
    fileLabel.className = 'pin-image-label'
    fileLabel.textContent = currentImage ? 'Replace photo' : 'Add photo'
    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = 'image/png,image/jpeg,image/webp'
    fileLabel.append(fileInput)

    const imageStatus = document.createElement('span')
    imageStatus.className = 'pin-editor-status'
    imageStatus.setAttribute('role', 'status')

    fileInput.addEventListener('change', async () => {
      const [file] = fileInput.files || []
      if (!file) return

      fileInput.disabled = true
      imageStatus.textContent = 'Preparing photo…'
      try {
        const webp = await convertImageToWebp(file)
        const uploadedImage = await onUpload(pin, slot, webp)
        pin.images = pin.images.filter((image) => image.slot !== slot)
        pin.images.push(uploadedImage)
        preview.src = uploadedImage.url
        preview.alt = `Photo ${slot} for ${pin.title || 'this location'}`
        preview.hidden = false
        placeholder.hidden = true
        fileLabel.firstChild.textContent = 'Replace photo'
        imageStatus.textContent = uploadedImage.warning || 'Photo saved.'
      } catch (error) {
        imageStatus.textContent = error.message
      } finally {
        fileInput.disabled = false
        fileInput.value = ''
      }
    })

    imageCard.append(preview, placeholder, fileLabel, imageStatus)
    imagesGrid.append(imageCard)
  })

  const footer = document.createElement('div')
  footer.className = 'pin-editor-footer'
  const saveButton = document.createElement('button')
  saveButton.type = 'submit'
  saveButton.textContent = 'Save details'
  const formStatus = document.createElement('span')
  formStatus.className = 'pin-editor-status'
  formStatus.setAttribute('role', 'status')
  footer.append(saveButton, formStatus)

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    saveButton.disabled = true
    formStatus.textContent = 'Saving…'

    try {
      await onSave(pin, {
        title: titleInput.value,
        description: descriptionInput.value,
        beer_date: beerDateInput.value,
        beer_name: beerNameInput.value,
        venue: venueInput.value
      })
      heading.textContent = pin.title || 'Location details'
      formStatus.textContent = 'Details saved.'
    } catch (error) {
      formStatus.textContent = error.message
    } finally {
      saveButton.disabled = false
    }
  })

  form.append(
    heading,
    titleLabel,
    descriptionLabel,
    beerDateLabel,
    beerNameLabel,
    venueLabel,
    imagesHeading,
    imagesHelp,
    imagesGrid,
    footer
  )
  return form
}

function App() {
  const mapRef = useRef()
  const mapContainerRef = useRef()
  const [center, setCenter] = useState(INITIAL_CENTER)
  const [zoom, setZoom] = useState(INITIAL_ZOOM)
  const [isAddingPin, setIsAddingPin] = useState(false)
  const [isRemovingPin, setIsRemovingPin] = useState(false)
  const [isPresenting, setIsPresenting] = useState(false)
  const [pinCount, setPinCount] = useState(0)
  const [errorMessage, setErrorMessage] = useState('')

  const addPinModeRef = useRef(false)
  const removePinModeRef = useRef(false)
  const pinsRef = useRef([])
  const presentationRef = useRef({ isActive: false, timer: null, idleHandler: null })

  const removePinFromMap = (pin) => {
    pin.popup.remove()
    pin.marker.remove()
    pinsRef.current = pinsRef.current.filter((savedPin) => savedPin !== pin)
    setPinCount(pinsRef.current.length)
  }

  const stopPresentation = () => {
    const presentation = presentationRef.current
    if (!presentation.isActive) return

    presentation.isActive = false
    if (presentation.timer !== null) {
      window.clearTimeout(presentation.timer)
      presentation.timer = null
    }
    if (presentation.idleHandler !== null) {
      mapRef.current.off('idle', presentation.idleHandler)
      presentation.idleHandler = null
    }

    mapRef.current.stop()
    pinsRef.current.forEach((pin) => pin.popup.remove())
    setIsPresenting(false)
  }

  useEffect(() => {
    const map = new mapboxgl.Map({
      accessToken: import.meta.env.VITE_MAPBOX_ACCESS_TOKEN,
      container: mapContainerRef.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM
    })
    mapRef.current = map

    const savePinDetails = async (pin, details) => {
      const updated = await requestApi(`/api/locations/${pin.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details)
      })
      Object.assign(pin, updated)
      pin.marker.getElement().setAttribute(
        'aria-label',
        `Open details for ${pin.title || 'unnamed location'}`
      )
    }

    const uploadPinImage = async (pin, slot, image) => {
      const uploaded = await requestApi(`/api/locations/${pin.id}/images/${slot}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/webp' },
        body: image
      })
      return { slot, url: uploaded.url, warning: uploaded.warning }
    }

    const createMapPin = (location, openPopup = false) => {
      const markerElement = document.createElement('button')
      markerElement.type = 'button'
      markerElement.className = 'custom-pin'
      markerElement.setAttribute(
        'aria-label',
        `Open details for ${location.title || 'unnamed location'}`
      )

      const pin = {
        ...location,
        coordinates: [location.longitude, location.latitude],
        images: location.images || [],
        marker: null,
        popup: null
      }
      const popupContent = createPinEditor(pin, savePinDetails, uploadPinImage)
      const popup = new mapboxgl.Popup({
        offset: 28,
        className: 'custom-pin-popup',
        maxWidth: 'none'
      }).setDOMContent(popupContent)
      const marker = new mapboxgl.Marker(markerElement, { anchor: 'bottom' })
        .setLngLat(pin.coordinates)
        .setPopup(popup)
        .addTo(map)

      pin.marker = marker
      pin.popup = popup
      pinsRef.current.push(pin)
      setPinCount(pinsRef.current.length)

      markerElement.addEventListener('click', async (event) => {
        if (!removePinModeRef.current) return

        event.stopImmediatePropagation()
        if (window.confirm('Are you sure you want to remove this pin?')) {
          try {
            const result = await requestApi(`/api/locations/${pin.id}`, { method: 'DELETE' })
            removePinFromMap(pin)
            setErrorMessage(result.warning || '')
          } catch (error) {
            if (error.deleted) removePinFromMap(pin)
            setErrorMessage(error.message)
          }
        }

        removePinModeRef.current = false
        setIsRemovingPin(false)
        map.getCanvas().style.cursor = ''
      }, true)

      if (openPopup) popup.addTo(map)
      return pin
    }

    const loadLocations = async () => {
      try {
        const locations = await requestApi('/api/locations')
        locations.forEach((location) => createMapPin(location))
      } catch (error) {
        console.error('Could not load saved locations:', error)
        setErrorMessage(`Could not load saved locations: ${error.message}`)
      }
    }

    const handleMapClick = async (event) => {
      if (!addPinModeRef.current) return

      addPinModeRef.current = false
      setIsAddingPin(false)
      map.getCanvas().style.cursor = ''

      try {
        const location = await requestApi('/api/locations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            longitude: event.lngLat.lng,
            latitude: event.lngLat.lat
          })
        })
        createMapPin(location, true)
        setErrorMessage('')
      } catch (error) {
        setErrorMessage(`Could not save this location: ${error.message}`)
      }
    }

    map.on('load', loadLocations)
    map.on('move', () => {
      const mapCenter = map.getCenter()
      setCenter([mapCenter.lng, mapCenter.lat])
      setZoom(map.getZoom())
    })
    map.on('click', handleMapClick)
    map.on('error', (event) => {
      console.error('Mapbox map error:', event.error)
    })

    return () => {
      const presentation = presentationRef.current
      if (presentation.timer !== null) window.clearTimeout(presentation.timer)
      if (presentation.idleHandler !== null) map.off('idle', presentation.idleHandler)
      presentation.isActive = false
      map.remove()
    }
  }, [])

  const handleMapReset = () => {
    mapRef.current.flyTo({ center: INITIAL_CENTER, zoom: INITIAL_ZOOM })
  }

  const handleAddPinClick = () => {
    const nextMode = !addPinModeRef.current
    addPinModeRef.current = nextMode
    removePinModeRef.current = false
    setIsAddingPin(nextMode)
    setIsRemovingPin(false)
    mapRef.current.getCanvas().style.cursor = nextMode ? 'crosshair' : ''
  }

  const handleRemovePinClick = () => {
    const nextMode = !removePinModeRef.current
    removePinModeRef.current = nextMode
    addPinModeRef.current = false
    setIsRemovingPin(nextMode)
    setIsAddingPin(false)
    mapRef.current.getCanvas().style.cursor = nextMode ? 'pointer' : ''
  }

  const handlePresentationClick = () => {
    if (presentationRef.current.isActive) {
      stopPresentation()
      return
    }
    if (pinsRef.current.length === 0) return

    addPinModeRef.current = false
    removePinModeRef.current = false
    setIsAddingPin(false)
    setIsRemovingPin(false)
    mapRef.current.getCanvas().style.cursor = ''
    pinsRef.current.forEach((pin) => pin.popup.remove())

    const presentation = presentationRef.current
    presentation.isActive = true
    setIsPresenting(true)

    const showPin = (index) => {
      if (!presentation.isActive || pinsRef.current.length === 0) return

      const pinIndex = index % pinsRef.current.length
      const pin = pinsRef.current[pinIndex]
      const map = mapRef.current
      let popupOpened = false
      const openPopup = () => {
        if (popupOpened) return
        popupOpened = true
        map.off('idle', openPopup)
        presentation.idleHandler = null
        if (!presentation.isActive) return

        pin.popup.addTo(map)
        presentation.timer = window.setTimeout(() => {
          presentation.timer = null
          pin.popup.remove()
          showPin((pinIndex + 1) % pinsRef.current.length)
        }, 10000)
      }

      presentation.idleHandler = openPopup
      map.on('idle', openPopup)
      map.flyTo({
        center: pin.coordinates,
        zoom: Math.max(map.getZoom(), 9),
        duration: 4000
      })
      if (!map.isMoving() && map.loaded()) openPopup()
    }

    showPin(0)
  }

  return (
    <>
      <div className="sidebar">
        Longitude: {center[0].toFixed(4)} | Latitude: {center[1].toFixed(4)} | Zoom: {zoom.toFixed(2)}
      </div>
      {errorMessage && (
        <div className="app-error" role="alert">
          <span>{errorMessage}</span>
          <button type="button" aria-label="Dismiss error" onClick={() => setErrorMessage('')}>×</button>
        </div>
      )}
      <button className="reset-button" onClick={handleMapReset} disabled={isPresenting}>
        Reset
      </button>
      <button className="add-pin-button" onClick={handleAddPinClick} disabled={isPresenting}>
        {isAddingPin ? 'Cancel pin' : 'Add pin'}
      </button>
      <button className="remove-pin-button" onClick={handleRemovePinClick} disabled={isPresenting}>
        {isRemovingPin ? 'Cancel removal' : 'Remove pin'}
      </button>
      <button
        className="presentation-button"
        onClick={handlePresentationClick}
        disabled={!isPresenting && pinCount === 0}
      >
        {isPresenting ? 'Stop Presentation' : 'Presentation Mode'}
      </button>
      <div id="map-container" ref={mapContainerRef} />
    </>
  )
}

export default App
