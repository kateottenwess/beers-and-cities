import { useRef, useEffect, useState } from 'react'
import mapboxgl from 'mapbox-gl'

import 'mapbox-gl/dist/mapbox-gl.css'

import './App.css'

const INITIAL_CENTER = [8.8768, 50.0798]
const INITIAL_ZOOM = 4
const IMAGE_SLOTS = [1, 2, 3]
const PIN_SOURCE_ID = 'location-pins'
const PIN_LAYER_ID = 'location-pin-symbols'
const PIN_IMAGE_ID = 'location-pin-icon'

function createPinIcon() {
  const canvas = document.createElement('canvas')
  canvas.width = 68
  canvas.height = 84
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Your browser could not draw the map pin icon.')

  context.scale(2, 2)
  context.fillStyle = '#d94b43'
  context.shadowColor = 'rgba(0, 0, 0, 0.35)'
  context.shadowBlur = 3
  context.shadowOffsetY = 2
  context.beginPath()
  context.moveTo(17, 42)
  context.bezierCurveTo(13, 36, 0, 24, 0, 17)
  context.arc(17, 17, 17, Math.PI, 0)
  context.bezierCurveTo(34, 24, 21, 36, 17, 42)
  context.closePath()
  context.fill()

  context.shadowColor = 'transparent'
  context.shadowBlur = 0
  context.shadowOffsetY = 0
  context.beginPath()
  context.arc(17, 14, 6, 0, Math.PI * 2)
  context.fillStyle = '#fff'
  context.fill()
  return context.getImageData(0, 0, canvas.width, canvas.height)
}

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

async function convertImageToJpeg(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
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

  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()

  const jpeg = await new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Your browser could not convert this image.'))
    }, 'image/jpeg', 0.82)
  })

  if (jpeg.type !== 'image/jpeg') {
    throw new Error('This browser could not convert the image to JPEG.')
  }
  if (jpeg.size > 5 * 1024 * 1024) {
    throw new Error('The compressed image must be 5 MB or smaller.')
  }

  return jpeg
}

function createPinEditor(pin, {
  isNew = false,
  onSave,
  onUpload,
  onCreate,
  onCreated,
  onCancel
}) {
  const popupContent = document.createElement('div')
  popupContent.className = 'pin-popup'
  popupContent.addEventListener('click', (event) => event.stopPropagation())

  const heading = document.createElement('h2')
  heading.className = 'pin-editor-heading'
  heading.textContent = isNew ? 'Add location' : pin.title

  const carousel = document.createElement('div')
  carousel.className = 'pin-carousel'
  const photo = document.createElement('img')
  photo.className = 'pin-carousel-photo'
  photo.alt = ''
  photo.hidden = true
  const photoPlaceholder = document.createElement('div')
  photoPlaceholder.className = 'pin-carousel-placeholder'
  photoPlaceholder.textContent = 'No photos'
  const previousButton = document.createElement('button')
  previousButton.type = 'button'
  previousButton.className = 'pin-carousel-previous'
  previousButton.textContent = '‹'
  previousButton.setAttribute('aria-label', 'Previous photo')
  const nextButton = document.createElement('button')
  nextButton.type = 'button'
  nextButton.className = 'pin-carousel-next'
  nextButton.textContent = '›'
  nextButton.setAttribute('aria-label', 'Next photo')
  const imageCounter = document.createElement('span')
  imageCounter.className = 'pin-carousel-counter'
  carousel.append(photo, photoPlaceholder, previousButton, nextButton, imageCounter)

  const detailsPanel = document.createElement('div')
  detailsPanel.className = 'pin-details'
  const narrative = document.createElement('p')
  narrative.className = 'pin-narrative'
  detailsPanel.append(narrative)
  const metadata = document.createElement('dl')
  metadata.className = 'pin-metadata'
  const metadataValues = {}
  for (const [field, label] of [
    ['beer_name', 'Beer'],
    ['venue', 'Consumed at'],
    ['beer_date', 'Date consumed']
  ]) {
    const term = document.createElement('dt')
    term.textContent = label
    const value = document.createElement('dd')
    metadataValues[field] = value
    metadata.append(term, value)
  }
  detailsPanel.append(metadata)
  const popupBody = document.createElement('div')
  popupBody.className = 'pin-popup-body'
  popupBody.append(detailsPanel, carousel)

  const editButton = document.createElement('button')
  editButton.type = 'button'
  editButton.className = 'pin-edit-button'
  editButton.textContent = 'Edit details'
  editButton.hidden = isNew

  const form = document.createElement('form')
  form.className = 'pin-editor'
  form.hidden = !isNew
  const fields = {}

  const addField = (labelText, key, type, maxLength) => {
    const label = document.createElement('label')
    label.textContent = labelText
    const input = document.createElement(type === 'textarea' ? 'textarea' : 'input')
    if (type !== 'textarea') input.type = type
    if (maxLength) input.maxLength = maxLength
    input.required = true
    input.value = pin[key] || ''
    if (type === 'textarea') {
      input.rows = 4
      input.placeholder = 'Write a short city narrative'
    }
    fields[key] = input
    label.append(input)
    form.append(label)
  }

  addField('City, country', 'title', 'text', 120)
  addField('City narrative', 'description', 'textarea', 4000)
  addField('Date beer was consumed', 'beer_date', 'date')
  addField('Beer name', 'beer_name', 'text', 160)
  addField('Consumed at', 'venue', 'text', 200)

  const imagesHeading = document.createElement('h3')
  imagesHeading.textContent = 'Photos'
  const imagesHelp = document.createElement('p')
  imagesHelp.className = 'pin-editor-help'
  imagesHelp.textContent = isNew
    ? 'Select the beer photo first, then two additional photos. All three are required.'
    : 'Choose a photo to replace that slot. Images are resized to JPEG before upload.'
  form.append(imagesHeading, imagesHelp)

  const imageInputs = []
  const imageUploads = document.createElement('div')
  imageUploads.className = 'pin-image-uploads'

  IMAGE_SLOTS.forEach((slot) => {
    const uploadRow = document.createElement('div')
    uploadRow.className = 'pin-image-upload'
    const fileLabel = document.createElement('label')
    fileLabel.textContent = slot === 1 ? 'Beer image' : `Photo ${slot}`
    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = 'image/png,image/jpeg,image/webp'
    fileInput.required = isNew
    fileLabel.append(fileInput)
    imageInputs.push(fileInput)

    const imageStatus = document.createElement('span')
    imageStatus.className = 'pin-editor-status'
    imageStatus.setAttribute('role', 'status')

    fileInput.addEventListener('change', async () => {
      const [file] = fileInput.files || []
      if (!file) return

      if (isNew) {
        imageStatus.textContent = file.name
        return
      }

      fileInput.disabled = true
      imageStatus.textContent = 'Preparing photo…'
      try {
        const jpeg = await convertImageToJpeg(file)
        const uploadedImage = await onUpload(pin, slot, jpeg)
        pin.images = pin.images.filter((image) => image.slot !== slot)
        pin.images.push(uploadedImage)
        pin.images.sort((left, right) => left.slot - right.slot)
        pin.setImageIndex(pin.images.findIndex((image) => image.slot === slot))
        imageStatus.textContent = uploadedImage.warning || 'Photo saved.'
      } catch (error) {
        imageStatus.textContent = error.message
      } finally {
        fileInput.disabled = false
        fileInput.value = ''
      }
    })

    uploadRow.append(fileLabel, imageStatus)
    imageUploads.append(uploadRow)
  })

  const footer = document.createElement('div')
  footer.className = 'pin-editor-footer'
  const saveButton = document.createElement('button')
  saveButton.type = 'submit'
  saveButton.textContent = isNew ? 'Save pin' : 'Save changes'
  const cancelButton = document.createElement('button')
  cancelButton.type = 'button'
  cancelButton.className = 'pin-cancel-button'
  cancelButton.textContent = 'Cancel'
  const formStatus = document.createElement('span')
  formStatus.className = 'pin-editor-status'
  formStatus.setAttribute('role', 'status')
  footer.append(saveButton, cancelButton, formStatus)
  form.append(imageUploads, footer)

  const updateCarousel = () => {
    const images = [...(pin.images || [])].sort((left, right) => left.slot - right.slot)
    if (images.length === 0) {
      photo.hidden = true
      photo.removeAttribute('src')
      photoPlaceholder.hidden = false
      previousButton.hidden = true
      nextButton.hidden = true
      imageCounter.hidden = true
      pin.imageIndex = 0
      return
    }

    pin.imageIndex = ((pin.imageIndex || 0) % images.length + images.length) % images.length
    const image = images[pin.imageIndex]
    photo.src = image.url
    photo.alt = `${pin.title || 'Location'} photo ${pin.imageIndex + 1} of ${images.length}`
    photo.hidden = false
    photoPlaceholder.hidden = true
    previousButton.hidden = images.length < 2
    nextButton.hidden = images.length < 2
    imageCounter.hidden = false
    imageCounter.textContent = `${pin.imageIndex + 1} / ${images.length}`
  }

  pin.setImageIndex = (index) => {
    pin.imageIndex = index
    updateCarousel()
  }

  previousButton.addEventListener('click', () => pin.setImageIndex((pin.imageIndex || 0) - 1))
  nextButton.addEventListener('click', () => pin.setImageIndex((pin.imageIndex || 0) + 1))

  const updateDetails = () => {
    heading.textContent = pin.title || 'Location details'
    narrative.textContent = pin.description
    for (const field of Object.keys(metadataValues)) {
      metadataValues[field].textContent = pin[field] || ''
    }
  }

  const setEditing = (editing) => {
    detailsPanel.hidden = editing || isNew
    carousel.hidden = isNew
    form.hidden = !editing
    editButton.hidden = editing || isNew
  }

  editButton.addEventListener('click', () => setEditing(true))
  cancelButton.addEventListener('click', () => {
    if (isNew) {
      onCancel()
      return
    }
    for (const [key, input] of Object.entries(fields)) input.value = pin[key] || ''
    setEditing(false)
  })

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    saveButton.disabled = true
    cancelButton.disabled = true
    formStatus.textContent = isNew ? 'Saving pin and photos…' : 'Saving…'

    try {
      const details = Object.fromEntries(
        Object.entries(fields).map(([key, input]) => [key, input.value])
      )
      if (isNew) {
        const files = imageInputs.map((input) => input.files?.[0])
        const created = await onCreate(pin, details, files)
        onCreated(created)
      } else {
        await onSave(pin, details)
        updateDetails()
        setEditing(false)
      }
    } catch (error) {
      formStatus.textContent = error.message
    } finally {
      saveButton.disabled = false
      cancelButton.disabled = false
    }
  })

  updateDetails()
  updateCarousel()
  popupContent.append(heading, popupBody, editButton, form)
  return popupContent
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

  const updatePinSource = () => {
    const source = mapRef.current?.getSource(PIN_SOURCE_ID)
    if (!source) return
    source.setData({
      type: 'FeatureCollection',
      features: pinsRef.current.map((pin) => ({
        type: 'Feature',
        id: pin.id,
        geometry: { type: 'Point', coordinates: pin.coordinates },
        properties: { locationId: pin.id }
      }))
    })
  }

  const removePinFromMap = (pin) => {
    pin.popup.remove()
    pin.accessibleButton.remove()
    pinsRef.current = pinsRef.current.filter((savedPin) => savedPin !== pin)
    updatePinSource()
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
      pin.accessibleButton.setAttribute(
        'aria-label',
        `Open details for ${pin.title || 'unnamed location'}`
      )
    }

    const uploadPinImage = async (pin, slot, image) => {
      const uploaded = await requestApi(`/api/locations/${pin.id}/images/${slot}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: image
      })
      return { slot, url: uploaded.url, warning: uploaded.warning }
    }

    const createPinWithImages = async (draft, details, files) => {
      const preparedImages = await Promise.all(files.map(convertImageToJpeg))
      const location = await requestApi('/api/locations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          longitude: draft.longitude,
          latitude: draft.latitude,
          ...details
        })
      })

      try {
        const images = []
        for (const [index, image] of preparedImages.entries()) {
          images.push(await uploadPinImage(location, index + 1, image))
        }
        return { ...location, images }
      } catch (error) {
        try {
          await requestApi(`/api/locations/${location.id}`, { method: 'DELETE' })
        } catch (cleanupError) {
          const cleanupMessage = cleanupError.deleted
            ? `The incomplete pin was removed, but image cleanup reported: ${cleanupError.message}`
            : `The incomplete pin may remain and needs cleanup: ${cleanupError.message}`
          throw new Error(`${error.message} ${cleanupMessage}`)
        }
        throw error
      }
    }

    const activatePin = async (pin) => {
      if (!removePinModeRef.current) {
        pin.setImageIndex(0)
        pin.popup.setLngLat(map.getCenter()).addTo(map)
        return
      }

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
    }

    const createMapPin = (location, openPopup = false) => {
      const accessibleButton = document.createElement('button')
      accessibleButton.type = 'button'
      accessibleButton.className = 'pin-accessibility-control'
      accessibleButton.setAttribute(
        'aria-label',
        `Open details for ${location.title || 'unnamed location'}`
      )

      const pin = {
        ...location,
        coordinates: [location.longitude, location.latitude],
        images: location.images || [],
        accessibleButton,
        popup: null
      }
      const popupContent = createPinEditor(pin, {
        onSave: savePinDetails,
        onUpload: uploadPinImage
      })
      const popup = new mapboxgl.Popup({
        anchor: 'center',
        className: 'custom-pin-popup',
        maxWidth: 'none'
      })
        .setLngLat(pin.coordinates)
        .setDOMContent(popupContent)

      pin.popup = popup
      accessibleButton.addEventListener('click', () => activatePin(pin))
      map.getContainer().append(accessibleButton)
      pinsRef.current.push(pin)
      updatePinSource()
      setPinCount(pinsRef.current.length)

      if (openPopup) {
        pin.setImageIndex(0)
        popup.setLngLat(map.getCenter()).addTo(map)
      }
      return pin
    }

    const findPinForFeature = (feature) => {
      const pinId = feature.properties?.locationId ?? feature.id
      const pinById = pinsRef.current.find(
        (savedPin) => pinId != null && String(savedPin.id) === String(pinId)
      )
      if (pinById) return pinById

      const coordinates = feature.geometry?.coordinates
      if (!coordinates) return null
      return pinsRef.current.find(
        (savedPin) =>
          savedPin.coordinates[0] === coordinates[0] &&
          savedPin.coordinates[1] === coordinates[1]
      ) || null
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
      if (
        map.getLayer(PIN_LAYER_ID) &&
        map.queryRenderedFeatures(event.point, { layers: [PIN_LAYER_ID] }).length > 0
      ) {
        return
      }

      addPinModeRef.current = false
      setIsAddingPin(false)
      map.getCanvas().style.cursor = ''

      const draft = {
        longitude: event.lngLat.lng,
        latitude: event.lngLat.lat,
        title: '',
        description: '',
        beer_date: '',
        beer_name: '',
        venue: '',
        images: []
      }
      let draftPopup
      const popupContent = createPinEditor(draft, {
        isNew: true,
        onCreate: createPinWithImages,
        onCreated: (location) => {
          draftPopup.remove()
          createMapPin(location, true)
          setErrorMessage('')
        },
        onCancel: () => draftPopup.remove()
      })
      draftPopup = new mapboxgl.Popup({
        anchor: 'center',
        className: 'custom-pin-popup',
        maxWidth: 'none'
      })
        .setLngLat(map.getCenter())
        .setDOMContent(popupContent)
        .addTo(map)
    }

    map.addControl(
      new mapboxgl.NavigationControl({ showCompass: false }),
      'bottom-left'
    )

    map.on('style.load', () => {
      try {
        map.addImage(PIN_IMAGE_ID, createPinIcon(), { pixelRatio: 2 })
        map.addSource(PIN_SOURCE_ID, {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] }
        })
        map.addLayer({
          id: PIN_LAYER_ID,
          type: 'symbol',
          source: PIN_SOURCE_ID,
          layout: {
            'icon-image': PIN_IMAGE_ID,
            'icon-anchor': 'bottom',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true
          }
        })
        updatePinSource()
        map.on('click', PIN_LAYER_ID, (event) => {
          const feature = event.features?.[0]
          if (!feature) return

          const pin = findPinForFeature(feature)
          if (pin) {
            activatePin(pin)
          } else {
            console.error('Could not find the saved pin for a clicked map feature:', feature)
            setErrorMessage('Could not open this pin. Reload the map and try again.')
          }
        })
        map.on('mouseenter', PIN_LAYER_ID, () => {
          map.getCanvas().style.cursor = 'pointer'
        })
        map.on('mouseleave', PIN_LAYER_ID, () => {
          map.getCanvas().style.cursor = addPinModeRef.current
            ? 'crosshair'
            : removePinModeRef.current
              ? 'pointer'
              : ''
        })
      } catch (error) {
        console.error('Could not initialize map pins:', error)
        setErrorMessage(`Could not initialize map pins: ${error.message}`)
      }
    })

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
      const showNextImage = () => {
        presentation.timer = window.setTimeout(() => {
          presentation.timer = null
          if (!presentation.isActive) return

          const nextImageIndex = (pin.imageIndex || 0) + 1
          if (nextImageIndex < pin.images.length) {
            pin.setImageIndex(nextImageIndex)
            showNextImage()
            return
          }

          pin.popup.remove()
          showPin((pinIndex + 1) % pinsRef.current.length)
        }, 10000)
      }
      const openPopup = () => {
        if (popupOpened) return
        popupOpened = true
        map.off('idle', openPopup)
        presentation.idleHandler = null
        if (!presentation.isActive) return

        pin.setImageIndex(0)
        pin.popup.setLngLat(pin.coordinates).addTo(map)
        showNextImage()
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
