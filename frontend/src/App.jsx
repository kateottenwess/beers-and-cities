import { useRef, useEffect, useState } from 'react'
import mapboxgl from 'mapbox-gl'

import 'mapbox-gl/dist/mapbox-gl.css'

import './App.css'

const INITIAL_CENTER = [
  -74.0242,
  40.6941
]
const INITIAL_ZOOM = 10.12

function App() {
  const mapRef = useRef()
  const mapContainerRef = useRef()

  const [center, setCenter] = useState(INITIAL_CENTER)
  const [zoom, setZoom] = useState(INITIAL_ZOOM)
  const [isAddingPin, setIsAddingPin] = useState(false)
  const [isRemovingPin, setIsRemovingPin] = useState(false)
  const addPinModeRef = useRef(false)
  const removePinModeRef = useRef(false)

  useEffect(() => {
    mapRef.current = new mapboxgl.Map({
      accessToken: 'Import your mapbox access token here',
      container: mapContainerRef.current,
      style: 'mapbox://styles/mapbox/streets-v12',
      center: center,
      zoom: zoom
    });

    mapRef.current.on('move' , ()=> {
      // get the current center coordinates and zoom level from the map
      const mapCenter = mapRef.current.getCenter()
      const mapZoom = mapRef.current.getZoom()

      // update state
      setCenter([ mapCenter.lng, mapCenter.lat ])
      setZoom(mapZoom)
    });

    mapRef.current.on('click', (event) => {
      if (!addPinModeRef.current) return

      const marker = new mapboxgl.Marker({ color: 'red' })
        .setLngLat([event.lngLat.lng, event.lngLat.lat])
        .addTo(mapRef.current)

      marker.getElement().addEventListener('click', (markerClickEvent) => {
        markerClickEvent.stopPropagation()
        if (!removePinModeRef.current) return

        if (window.confirm('Are you sure you want to remove this pin?')) marker.remove()

        removePinModeRef.current = false
        setIsRemovingPin(false)
        mapRef.current.getCanvas().style.cursor = ''
      })

      addPinModeRef.current = false
      setIsAddingPin(false)
      mapRef.current.getCanvas().style.cursor = ''
    })

    mapRef.current.on('error', (event) => {
      console.error('Mapbox map error:', event.error)
    })

    return () => {
      mapRef.current.remove()
    }
  }, 
[])

  const handleMapReset = () => {
    mapRef.current.flyTo({
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM
    })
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

  return (
    <>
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