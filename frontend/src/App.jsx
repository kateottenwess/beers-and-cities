import { useRef, useEffect, useState } from 'react'
import mapboxgl from 'mapbox-gl'

import 'mapbox-gl/dist/mapbox-gl.css'

import './App.css'

const INITIAL_CENTER = [
  8.8768,
  50.0798
]
const INITIAL_ZOOM = 4

function App() {
  // Keep the map instance and container available to both React and Mapbox callbacks.
  const mapRef = useRef()
  const mapContainerRef = useRef()

  // React state updates the displayed coordinates and button labels.
  const [center, setCenter] = useState(INITIAL_CENTER)
  const [zoom, setZoom] = useState(INITIAL_ZOOM)
  const [isAddingPin, setIsAddingPin] = useState(false)
  const [isRemovingPin, setIsRemovingPin] = useState(false)
  const [isPresenting, setIsPresenting] = useState(false)
  const [pinCount, setPinCount] = useState(0)

  // The map event listeners are created once, so refs let them read the current mode.
  const addPinModeRef = useRef(false)
  const removePinModeRef = useRef(false)
  const pinsRef = useRef([])
  const presentationRef = useRef({ isActive: false, timer: null, idleHandler: null })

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
    // Create the map after its container has been rendered.
    mapRef.current = new mapboxgl.Map({
      accessToken: import.meta.env.VITE_MAPBOX_ACCESS_TOKEN,
      container: mapContainerRef.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: center,
      zoom: zoom
    });

    mapRef.current.on('move' , ()=> {
      // Keep the coordinate and zoom readout in sync while the map moves.
      const mapCenter = mapRef.current.getCenter()
      const mapZoom = mapRef.current.getZoom()

      setCenter([ mapCenter.lng, mapCenter.lat ])
      setZoom(mapZoom)
    });

    mapRef.current.on('click', (event) => {
      // Only a map click in Add pin mode creates a marker.
      if (!addPinModeRef.current) return

      // Build a custom HTML marker instead of Mapbox's default pin.
      const markerElement = document.createElement('button')
      markerElement.type = 'button'
      markerElement.className = 'custom-pin'
      markerElement.setAttribute('aria-label', 'Open pin details')

      // These empty elements reserve space for a future image and text.
      const popupContent = document.createElement('div')
      popupContent.className = 'custom-pin-popup-content'

      const imagePlaceholder = document.createElement('div')
      imagePlaceholder.className = 'custom-pin-popup-image'
      imagePlaceholder.setAttribute('aria-hidden', 'true')

      const textPlaceholder = document.createElement('div')
      textPlaceholder.className = 'custom-pin-popup-text'
      textPlaceholder.setAttribute('aria-hidden', 'true')
      textPlaceholder.innerHTML = '<span></span><span></span><span></span>'
      popupContent.append(imagePlaceholder, textPlaceholder)

      // Attach the placeholder popup so Mapbox opens it when the marker is clicked.
      const popup = new mapboxgl.Popup({
        offset: 28,
        className: 'custom-pin-popup',
      }).setDOMContent(popupContent)

      // Use the clicked map coordinates and align the pin's tip to that location.
      const marker = new mapboxgl.Marker(markerElement, { anchor: 'bottom' })
        .setLngLat([event.lngLat.lng, event.lngLat.lat])
        .setPopup(popup)
        .addTo(mapRef.current)

      const pin = {
        marker,
        popup,
        coordinates: [event.lngLat.lng, event.lngLat.lat]
      }
      pinsRef.current.push(pin)
      setPinCount(pinsRef.current.length)

      // In removal mode, handle the click before Mapbox's popup click handler.
      markerElement.addEventListener('click', (markerClickEvent) => {
        if (!removePinModeRef.current) return

        markerClickEvent.stopImmediatePropagation()
        if (window.confirm('Are you sure you want to remove this pin?')) {
          popup.remove()
          marker.remove()
          pinsRef.current = pinsRef.current.filter((savedPin) => savedPin !== pin)
          setPinCount(pinsRef.current.length)
        }

        // Removal mode is one-shot, whether the user confirms or cancels.
        removePinModeRef.current = false
        setIsRemovingPin(false)
        mapRef.current.getCanvas().style.cursor = ''
      }, true)

      // Adding a pin also ends Add pin mode so the next map click won't add another.
      addPinModeRef.current = false
      setIsAddingPin(false)
      mapRef.current.getCanvas().style.cursor = ''
    })

    mapRef.current.on('error', (event) => {
      console.error('Mapbox map error:', event.error)
    })

    return () => {
      // Dispose of Mapbox's listeners and DOM when this component unmounts.
      if (presentationRef.current.timer !== null) {
        window.clearTimeout(presentationRef.current.timer)
      }
      if (presentationRef.current.idleHandler !== null) {
        mapRef.current.off('idle', presentationRef.current.idleHandler)
      }
      presentationRef.current.isActive = false
      mapRef.current.remove()
    }
  }, 
[])

  const handleMapReset = () => {
    // Animate the map back to its starting center and zoom.
    mapRef.current.flyTo({
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM
    })
  }

  const handleAddPinClick = () => {
    // Add and remove modes are mutually exclusive.
    const nextMode = !addPinModeRef.current
    addPinModeRef.current = nextMode
    removePinModeRef.current = false
    setIsAddingPin(nextMode)
    setIsRemovingPin(false)
    mapRef.current.getCanvas().style.cursor = nextMode ? 'crosshair' : ''
  }

  const handleRemovePinClick = () => {
    // In this mode, clicking a user-added pin asks before deleting it.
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

    // Close any popup the user opened before starting the slideshow.
    pinsRef.current.forEach((pin) => pin.popup.remove())

    const presentation = presentationRef.current
    presentation.isActive = true
    setIsPresenting(true)

    const showPin = (index) => {
      if (!presentation.isActive) return

      const pins = pinsRef.current
      if (pins.length === 0) return

      const pinIndex = index % pins.length
      const pin = pins[pinIndex]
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
          // Wrap to the first pin so the presentation continues until stopped.
          showPin((pinIndex + 1) % pins.length)
        }, 10000)
      }

      // Wait until the camera settles and the map finishes rendering, then show the popup.
      presentation.idleHandler = openPopup
      map.on('idle', openPopup)
      mapRef.current.flyTo({
        center: pin.coordinates,
        zoom: Math.max(mapRef.current.getZoom(), 9),
        duration: 4000
      })
      if (!map.isMoving() && map.loaded()) openPopup()
    }

    showPin(0)
  }

  return (
    <>
      {/* Map status and controls are layered over the map. */}
      <div className="sidebar">
        Longitude: {center[0].toFixed(4)} | Latitude: {center[1].toFixed(4)} | Zoom: {zoom.toFixed(2)}
      </div>
      <button className='reset-button' onClick={handleMapReset} disabled={isPresenting}>
        Reset
      </button>
      <button className='add-pin-button' onClick={handleAddPinClick} disabled={isPresenting}>
        {isAddingPin ? 'Cancel pin' : 'Add pin'}
      </button>
      <button className='remove-pin-button' onClick={handleRemovePinClick} disabled={isPresenting}>
        {isRemovingPin ? 'Cancel removal' : 'Remove pin'}
      </button>
      <button
        className='presentation-button'
        onClick={handlePresentationClick}
        disabled={!isPresenting && pinCount === 0}
      >
        {isPresenting ? 'Stop Presentation' : 'Presentation Mode'}
      </button>
      <div id='map-container' ref={mapContainerRef}/>
    </>
  )
  }

export default App