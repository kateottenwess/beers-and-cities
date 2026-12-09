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

  // The map event listeners are created once, so refs let them read the current mode.
  const addPinModeRef = useRef(false)
  const removePinModeRef = useRef(false)

  useEffect(() => {
    // Create the map after its container has been rendered.
    mapRef.current = new mapboxgl.Map({
      accessToken: 'Import mapbox access token here',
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

      // In removal mode, handle the click before Mapbox's popup click handler.
      markerElement.addEventListener('click', (markerClickEvent) => {
        if (!removePinModeRef.current) return

        markerClickEvent.stopImmediatePropagation()
        if (window.confirm('Are you sure you want to remove this pin?')) marker.remove()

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

  return (
    <>
      {/* Map status and controls are layered over the map. */}
      <div className="sidebar">
        Longitude: {center[0].toFixed(4)} | Latitude: {center[1].toFixed(4)} | Zoom: {zoom.toFixed(2)}
      </div>
      <button className='reset-button' onClick={handleMapReset}>
        Reset
      </button>
      <button className='add-pin-button' onClick={handleAddPinClick}>
        {isAddingPin ? 'Cancel pin' : 'Add pin'}
      </button>
      <button className='remove-pin-button' onClick={handleRemovePinClick}>
        {isRemovingPin ? 'Cancel removal' : 'Remove pin'}
      </button>
      <div id='map-container' ref={mapContainerRef}/>
    </>
  )
  }

export default App